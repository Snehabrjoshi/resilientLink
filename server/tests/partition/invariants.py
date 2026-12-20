"""Checks the database after a trial. See the table of invariants in section 9 of SPEC.md.

The log is replayed in the order it was written, which gives every record's exact value
at the moment each operation was processed.
"""

import json
from collections import Counter
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Any

from fastapi.encoders import jsonable_encoder
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import engine as database
from app.models import Conflict, Operation, Request, Supply
from app.sync.engine import conflict_state, state
from tests.partition.client import Json, Key, SimClient

NO_DUPLICATES = "No duplicates"
EVERY_EDIT = "Every edit accounted for"
LOG_EXPLAINS = "The log explains the state"
NO_BLIND_QUANTITY = "No blind quantity overwrite"
CONVERGENCE = "Convergence"

Violation = tuple[str, str]  # invariant, what went wrong


@dataclass
class Replayed:
    version: int = 0
    values: Json = field(default_factory=lambda: {"deleted": False})
    # Who last set the quantity, and at which version.
    quantity_device: str | None = None
    quantity_version: int = 0
    quantity_writers: dict[int, str] = field(default_factory=dict)  # version -> device


def find_violations(clients: list[SimClient], stats: Counter[str]) -> list[Violation]:
    with Session(database) as session:
        log = [
            jsonable_encoder(row)
            for row in session.scalars(select(Operation).order_by(Operation.seq))
        ]
        conflicts = {
            str(row.id): jsonable_encoder(conflict_state(row))
            for row in session.scalars(select(Conflict))
        }
        rows = [*session.scalars(select(Request)), *session.scalars(select(Supply))]
        records = {
            ("request" if isinstance(row, Request) else "supply", str(row.id)): jsonable_encoder(
                state(row)
            )
            for row in rows
        }

    for row in log:
        stats[f"ops {row['outcome']}"] += row["type"] != "resolve"
    for conflict in conflicts.values():
        stats[f"conflicts {conflict['status']}"] += 1
    return [
        *check_duplicates(clients, log),
        *check_log(clients, log, conflicts, records, stats),
        *check_convergence(clients, records, conflicts),
    ]


def check_duplicates(clients: list[SimClient], log: list[Json]) -> Iterator[Violation]:
    counts = Counter(row["op_id"] for row in log)
    for op_id, count in counts.items():
        if count > 1:
            yield NO_DUPLICATES, f"op {op_id} has {count} log rows"
    expected = {op_id for client in clients for op_id in client.sent_ops}
    expected |= {op_id for client in clients for op_id in client.accepted_resolutions}
    for op_id in expected - set(counts):
        yield NO_DUPLICATES, f"op {op_id} was generated but is not in the log"
    for op_id in set(counts) - expected:
        yield NO_DUPLICATES, f"op {op_id} is in the log but was never acknowledged"


def check_log(
    clients: list[SimClient],
    log: list[Json],
    conflicts: dict[str, Json],
    records: dict[Key, Json],
    stats: Counter[str],
) -> Iterator[Violation]:
    sent = {op_id: op for client in clients for op_id, op in client.sent_ops.items()}
    position = {row["op_id"]: index for index, row in enumerate(log)}
    screens = {op_id: shown for client in clients for op_id, shown in client.screens.items()}
    quantity_seen = {op_id: screen.quantity_seen for op_id, screen in screens.items()} | {
        op_id: resolution.seen_version
        for client in clients
        for op_id, resolution in client.accepted_resolutions.items()
    }
    replayed: dict[Key, Replayed] = {}

    for row in log:
        op_id, changes = row["op_id"], row["field_changes"]
        label = f"{row['type']} {op_id}"
        if row["outcome"] == "rejected":
            if not row["result"]["reason"] or changes or row["result_version"]:
                yield EVERY_EDIT, f"{label}: rejected without a reason, or with an effect"
            elif (
                -1 not in sent[op_id]["payload"].values()
                and "was deleted" not in (row["result"]["reason"])
            ):
                yield EVERY_EDIT, f"{label}: valid, but rejected: {row['result']['reason']}"
            continue
        key = (row["entity"], row["entity_id"])
        before = replayed.setdefault(key, Replayed())

        # Every field the person changed must have a visible outcome.
        matched = set()
        if row["type"] != "resolve":
            if row["payload"] != sent[op_id]["payload"]:
                yield EVERY_EDIT, f"{label}: the log does not hold what was sent"
            wanted = {"deleted": True} if row["type"] == "delete" else sent[op_id]["payload"]
            covered = set()
            for conflict_id in row["result"]["conflict_ids"]:
                conflict = conflicts[conflict_id]
                # A later edit from the same device may have replaced the incoming value.
                newest = log[position[conflict["incoming_op_id"]]]
                if (
                    newest["device_id"] != row["device_id"]
                    or position[newest["op_id"]] < position[op_id]
                ):
                    yield EVERY_EDIT, f"{label}: conflict {conflict_id} lost its value"
                covered |= set(wanted) if conflict["field"] == "deleted" else {conflict["field"]}
            for name, value in wanted.items():
                if name in changes:
                    if changes[name]["to"] != value:
                        yield EVERY_EDIT, f"{label}: {name} was applied with another value"
                elif name not in covered:
                    if before.values.get(name) != value:
                        yield EVERY_EDIT, f"{label}: {name} disappeared"
                    matched.add(name)

        # A quantity that landed must not replace one its author had not seen. Agreeing
        # with one they had not seen is the same mistake: 20 - 5 twice is 10, not 15.
        if (
            "quantity_available" in changes.keys() | matched
            and before.quantity_device not in (None, row["device_id"])
            and quantity_seen[op_id] < before.quantity_version
        ):
            yield (
                NO_BLIND_QUANTITY,
                (
                    f"{label}: replaced version {before.quantity_version}, but its author had "
                    f"only seen version {quantity_seen[op_id]}"
                ),
            )

        if "quantity_available" in row["payload"] and op_id in screens:
            screen = screens[op_id]
            hidden = range(screen.quantity_seen + 1, screen.copy_version + 1)
            if any(
                before.quantity_writers.get(v, row["device_id"]) != row["device_id"] for v in hidden
            ):
                stats["quantity edits hiding another device's newer quantity"] += 1

        # Replay.
        if not changes:
            if row["result_version"] is not None:
                yield LOG_EXPLAINS, f"{label}: new version without a change"
            continue
        if row["result_version"] != before.version + 1:
            yield LOG_EXPLAINS, f"{label}: version {before.version} to {row['result_version']}"
        for name, change in changes.items():
            if before.values.get(name) != change["from"]:
                yield LOG_EXPLAINS, f"{label}: {name} did not start from {change['from']}"
            before.values[name] = change["to"]
        before.version = row["result_version"]
        if "quantity_available" in changes:
            before.quantity_device = row["device_id"]
            before.quantity_version = row["result_version"]
            before.quantity_writers[before.version] = row["device_id"]

    if replayed.keys() != records.keys():
        yield LOG_EXPLAINS, "the log and the tables hold different records"
        return
    for key, expected in replayed.items():
        actual = {name: value for name, value in records[key].items() if name != "updated_at"}
        if actual != {**expected.values, "id": key[1], "version": expected.version}:
            yield LOG_EXPLAINS, f"{key}: the log gives {expected}, the table holds {actual}"


def check_convergence(
    clients: list[SimClient], records: dict[Key, Json], conflicts: dict[str, Json]
) -> Iterator[Violation]:
    for client in clients:
        if client.records != records:
            yield CONVERGENCE, f"{client.actor}'s records differ from the database"
        if client.conflicts != conflicts:
            yield CONVERGENCE, f"{client.actor}'s conflicts differ from the database"


def snapshot(log_columns: tuple[str, ...] = ("op_id", "outcome", "result", "field_changes")) -> str:
    """The whole log as text, to compare two runs of the same seed."""
    with Session(database) as session:
        rows: list[Any] = list(session.scalars(select(Operation).order_by(Operation.seq)))
        return json.dumps(
            jsonable_encoder([{name: getattr(row, name) for name in log_columns} for row in rows])
        )
