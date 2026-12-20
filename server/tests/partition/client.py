"""A simulated client that follows the same rules as the real one in client/src.

It also records what was on screen at every edit. The invariants use that record, never
base_version, because a client bug could send a base_version that claims too much.
"""

from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from random import Random
from typing import Any, Literal
from uuid import UUID

import httpx

Json = dict[str, Any]
Key = tuple[str, str]  # entity, id
Loss = Literal["request", "response"] | None


@dataclass(frozen=True)
class Screen:
    """What one person could see of one record when they opened it."""

    key: Key
    record: Json
    base_version: int
    # The version of the server copy that this person's knowledge of the quantity comes
    # from. Evidence for the invariants only; it is never sent.
    quantity_seen: int
    had_pending: bool
    # The server copy underneath, which pending ops may be covering.
    copy_version: int


@dataclass
class Resolution:
    conflict_id: str
    body: Json
    seen_version: int


@dataclass
class SimClient:
    api: httpx.Client
    rng: Random
    actor: str
    stats: Counter[str]
    online: bool = True
    cursor: int = 0
    clock: int = 0
    queue: list[Json] = field(default_factory=list)
    records: dict[Key, Json] = field(default_factory=dict)  # Server copies only.
    conflicts: dict[str, Json] = field(default_factory=dict)
    form: Screen | None = None
    waiting_resolution: Resolution | None = None

    # A complete history, for the invariants.
    sent_ops: dict[str, Json] = field(default_factory=dict)
    screens: dict[str, Screen] = field(default_factory=dict)
    accepted_resolutions: dict[str, Resolution] = field(default_factory=dict)
    refused_resolutions: set[str] = field(default_factory=set)

    def __post_init__(self) -> None:
        self.device_id = self.new_id()

    def new_id(self) -> str:
        return str(UUID(int=self.rng.getrandbits(128), version=4))

    # --- What the person sees (client/src/domain/view.ts) ---

    def pending(self, key: Key) -> list[Json]:
        return [op for op in self.queue if (op["entity"], op["entity_id"]) == key]

    def base_version(self, key: Key) -> int:
        """The oldest pending base_version, or else the version of the server copy."""
        pending = self.pending(key)
        version: int = pending[0]["base_version"] if pending else self.records[key]["version"]
        return version

    def look(self, key: Key) -> Screen | None:
        pending = self.pending(key)
        copy = self.records.get(key)
        record = dict(copy) if copy else None
        for op in pending:
            if op["type"] == "create":
                record = {**op["payload"], "id": op["entity_id"], "version": 0, "deleted": False}
            elif record and op["type"] == "update":
                record |= op["payload"]
            elif record:
                record["deleted"] = True
        if record is None or record["deleted"]:
            return None

        copy_version = copy["version"] if copy else 0
        quantity_seen = copy_version
        hidden_by = [op for op in pending if "quantity_available" in op["payload"]]
        if hidden_by:
            # The pending quantity covers the server's, so this person knows no more than
            # they did when they typed it.
            quantity_seen = self.screens[hidden_by[-1]["op_id"]].quantity_seen
        return Screen(
            key=key,
            record=record,
            base_version=self.base_version(key),
            quantity_seen=quantity_seen,
            had_pending=bool(pending),
            copy_version=copy_version,
        )

    def visible(self) -> list[Screen]:
        keys = dict.fromkeys(
            [*self.records, *((op["entity"], op["entity_id"]) for op in self.queue)]
        )
        return [screen for key in keys if (screen := self.look(key))]

    # --- Edits ---

    def create(self, entity: str, payload: Json) -> None:
        key = (entity, self.new_id())
        self.enqueue("create", payload, Screen(key, {}, 0, 0, False, 0))

    def update(self, screen: Screen, fields: Json) -> None:
        payload = {name: value for name, value in fields.items() if value != screen.record[name]}
        if payload:
            self.enqueue("update", payload, screen)

    def delete(self, screen: Screen) -> None:
        self.enqueue("delete", {}, screen)

    def enqueue(self, type: str, payload: Json, screen: Screen) -> None:
        self.clock += 1
        op: Json = {
            "op_id": self.new_id(),
            "device_id": self.device_id,
            "actor": self.actor,
            "entity": screen.key[0],
            "entity_id": screen.key[1],
            "type": type,
            "payload": payload,
            "base_version": screen.base_version,
            "created_at": f"2026-01-01T{self.clock // 60:02}:{self.clock % 60:02}:00.000Z",
        }
        self.queue.append(op)
        self.sent_ops[op["op_id"]] = op
        self.screens[op["op_id"]] = screen
        if screen.had_pending and screen.copy_version > screen.base_version:
            self.stats["edits with newer server data under pending ops"] += 1

    # --- Syncing (client/src/sync) ---

    def sync(
        self, limit: int = 100, loss: Loss = None, during: Callable[[], None] | None = None
    ) -> None:
        """Sends the oldest ops, collects every page, then stores everything at once.

        `during` runs while the response is on its way, as when a person keeps typing.
        """
        ops = self.queue[:limit]
        if loss == "request":
            self.stats["requests lost"] += 1
            return
        page = self.post(ops, self.cursor)
        results, changes = page["results"], page["changes"]
        while page["has_more"]:
            page = self.post([], page["cursor"])
            changes += page["changes"]
        if during:
            during()
        if loss == "response":
            self.stats["responses lost"] += 1
            return

        # The server's order within a page is arbitrary, and it would decide which record the
        # seed picks next. Sorting keeps a trial the same every time.
        for change in sorted(changes, key=lambda change: change["record"]["id"]):
            record = change["record"]
            if change["entity"] == "conflict":
                self.conflicts[record["id"]] = record
            else:
                self.records[(change["entity"], record["id"])] = record
        done = {result["op_id"] for result in results}
        self.queue = [op for op in self.queue if op["op_id"] not in done]
        self.cursor = page["cursor"]

    def post(self, ops: list[Json], since: int) -> Json:
        body = {"device_id": self.device_id, "ops": ops, "since": since}
        response = self.api.post("/sync", json=body)
        response.raise_for_status()
        result: Json = response.json()
        return result

    # --- Resolving ---

    def start_resolution(self, conflict: Json, choice: str, value: Any = None) -> None:
        """Decides from this client's own copies, which may be out of date."""
        version = self.records[(conflict["entity"], conflict["entity_id"])]["version"]
        body = {
            "op_id": self.new_id(),
            "device_id": self.device_id,
            "actor": self.actor,
            "choice": choice,
            "expected_version": version,
            "expected_incoming_op_id": conflict["incoming_op_id"],
        }
        if choice == "custom":
            body["value"] = value
        self.waiting_resolution = Resolution(conflict["id"], body, version)

    def send_resolution(self, loss: Loss = None) -> None:
        """Repeats the same op_id until an answer arrives."""
        resolution = self.waiting_resolution
        assert resolution and not self.queue
        if loss == "request":
            self.stats["requests lost"] += 1
            return
        url = f"/conflicts/{resolution.conflict_id}/resolve"
        response = self.api.post(url, json=resolution.body)
        if loss == "response":
            self.stats["responses lost"] += 1
            return
        self.waiting_resolution = None
        if response.status_code == 409:
            self.refused_resolutions.add(resolution.body["op_id"])
            self.stats["resolutions refused with 409"] += 1
            return
        response.raise_for_status()
        self.accepted_resolutions[resolution.body["op_id"]] = resolution
        self.stats["resolutions accepted"] += 1
