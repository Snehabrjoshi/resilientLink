"""One random trial: three clients edit the same few records across a bad network."""

from collections import Counter
from random import Random
from typing import Any
from uuid import UUID

import httpx
import pytest

from app.sync import engine
from tests.partition.client import Json, Loss, Screen, SimClient
from tests.support import truncate

FIRST_SEED = 20261219
PINS = [None, {"lat": 33.4, "lng": -111.9}, {"lat": 33.5, "lng": -112.0}]

# Few values per field, so clients often choose the same one.
VALUES: dict[str, dict[str, list[Any]]] = {
    "request": {
        "kind": ["water", "food", "medical"],
        "coords": PINS,
        "location_text": ["", "School", "Gym"],
        "people_count": [1, 2, 3],
        "urgency": ["low", "medium", "high"],
        "status": ["open", "assigned", "fulfilled", "cancelled"],
        "notes": ["", "a", "b"],
        "assigned_to": [None, "Alpha", "Bravo"],
    },
    "supply": {
        "name": ["Cots", "Beds"],
        "quantity_available": [0, 5, 10, 15, 20],
        "coords": PINS,
        "location_text": ["", "School", "Gym"],
        "notes": ["", "a", "b"],
    },
}
NEVER_EMPTIED = "the queues never emptied"


class Stuck(Exception):
    """Every client is online, but they cannot finish syncing."""


class Trial:
    def __init__(self, number: int, api: httpx.Client, patch: pytest.MonkeyPatch) -> None:
        self.seed = FIRST_SEED + number
        self.rng = Random(self.seed)
        self.stats: Counter[str] = Counter()
        self.clients = [
            SimClient(api, self.rng, name, self.stats) for name in ("Maya", "Sam", "Lee")
        ]
        # The server's own ids must come from the seed too.
        patch.setattr(
            engine, "new_conflict_id", lambda: UUID(int=self.rng.getrandbits(128), version=4)
        )
        # Small pages, so that most pulls need several.
        patch.setattr(engine, "FEED_PAGE", self.rng.randint(2, 8))

    def run(self) -> None:
        truncate()
        self.clients[0].create("supply", self.new_record("supply"))
        self.clients[0].create("request", self.new_record("request"))
        for client in self.clients:
            client.sync()

        for _ in range(self.rng.randint(40, 80)):
            self.step(self.rng.choice(self.clients))
        self.reconnect()
        self.work_through_conflicts()
        self.reconnect()

    def step(self, client: SimClient) -> None:
        actions = {
            self.edit: 35,
            self.sync: 40,
            self.change_connection: 10,
            self.resolve: 25,
            self.open_or_save_form: 8,
            self.create: 2,
            self.delete: 2,
            self.invalid_edit: 1,
        }
        (action,) = self.rng.choices(list(actions), weights=list(actions.values()))
        action(client)

    def reconnect(self) -> None:
        """Everyone is online, and nothing is lost any more."""
        for _ in range(20):
            for client in self.clients:
                client.online = True
                client.sync()
                if client.waiting_resolution and not client.queue:
                    client.send_resolution()
            # One more pull each, to see what the others did after they synced.
            for client in self.clients:
                client.sync()
            if not any(client.queue or client.waiting_resolution for client in self.clients):
                return
        raise Stuck(NEVER_EMPTIED)

    def work_through_conflicts(self) -> None:
        """Everyone is online and resolving at once, while edits still arrive. During the
        random steps few people have an empty queue, so few resolutions are tried there."""
        actions = [self.resolve, self.sync, self.edit]
        for _ in range(self.rng.randint(5, 15)):
            (action,) = self.rng.choices(actions, weights=[8, 2, 1])
            action(self.rng.choice(self.clients))

    # --- Actions ---

    def new_record(self, entity: str) -> Json:
        record = {name: self.rng.choice(values) for name, values in VALUES[entity].items()}
        return {**record, "unit": "cots"} if entity == "supply" else record

    def some_fields(self, entity: str) -> Json:
        names = self.rng.sample(list(VALUES[entity]), self.rng.randint(1, 3))
        if entity == "supply" and self.rng.random() < 0.8:
            names.append("quantity_available")
        return {name: self.rng.choice(VALUES[entity][name]) for name in names}

    def pick(self, client: SimClient) -> Screen | None:
        visible = client.visible()
        return self.rng.choice(visible) if visible else None

    def create(self, client: SimClient) -> None:
        entity = self.rng.choice(list(VALUES))
        client.create(entity, self.new_record(entity))

    def edit(self, client: SimClient) -> None:
        if screen := self.pick(client):
            client.update(screen, self.some_fields(screen.key[0]))

    def delete(self, client: SimClient) -> None:
        if screen := self.pick(client):
            client.delete(screen)

    def invalid_edit(self, client: SimClient) -> None:
        if screen := self.pick(client):
            field = "people_count" if screen.key[0] == "request" else "quantity_available"
            client.enqueue("update", {field: -1}, screen)

    def open_or_save_form(self, client: SimClient) -> None:
        """A form keeps what it showed when it opened, whatever syncs meanwhile."""
        if client.form is None:
            client.form = self.pick(client)
            return
        if client.form.base_version != getattr(client.look(client.form.key), "base_version", None):
            self.stats["forms saved after the record moved on"] += 1
        client.update(client.form, self.some_fields(client.form.key[0]))
        client.form = None

    def change_connection(self, client: SimClient) -> None:
        client.online = not client.online

    def loss(self) -> Loss:
        outcomes: list[Loss] = [None, "request", "response"]
        return self.rng.choices(outcomes, weights=[70, 15, 15])[0]

    def sync(self, client: SimClient) -> None:
        if not client.online:
            return
        # Newer server data can arrive while ops are pending in two ways: a long queue
        # goes in several batches, and people keep editing during a sync.
        limit = self.rng.choice([1, 1, 2, 100])
        during = (lambda: self.edit(client)) if self.rng.random() < 0.6 else None
        client.sync(limit, self.loss(), during)
        if self.rng.random() < 0.7:
            self.edit_again(client)

    def edit_again(self, client: SimClient) -> None:
        """The risky case: the screen still shows this person's own unsynced value, and
        the server copy underneath it may have just changed."""
        waiting = [screen for screen in client.visible() if screen.had_pending]
        if waiting:
            screen = self.rng.choice(waiting)
            fields = self.some_fields(screen.key[0])
            if screen.key[0] == "supply":
                fields["quantity_available"] = self.rng.choice([0, 5, 10, 15, 20])
            client.update(screen, fields)

    def resolve(self, client: SimClient) -> None:
        """Opening a conflict and choosing are separate steps, so the choice can be stale."""
        if not client.online:
            return
        if client.queue:  # Resolution needs an empty queue.
            client.sync(loss=self.loss())
            return
        if client.waiting_resolution:
            client.send_resolution(self.loss())
            return
        conflicts = [c for c in client.conflicts.values() if c["status"] == "open"]
        if not conflicts:
            return
        conflict = self.rng.choice(conflicts)
        choices = ["incoming", "current"]
        value = None
        if conflict["field"] != "deleted":
            choices.append("custom")
            value = self.rng.choice(VALUES[conflict["entity"]][conflict["field"]])
        client.start_resolution(conflict, self.rng.choice(choices), value)
        if self.rng.random() < 0.5:
            client.send_resolution(self.loss())
