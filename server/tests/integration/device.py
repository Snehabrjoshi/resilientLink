"""A minimal device for scripted tests. The partition suite has a full simulated client."""

import json
from typing import Any
from uuid import uuid4

import httpx

COTS = {
    "name": "Cots",
    "unit": "cots",
    "quantity_available": 40,
    "coords": None,
    "location_text": "Gym",
    "notes": "",
}
WATER = {
    "kind": "water",
    "coords": {"lat": 33.4, "lng": -111.9},
    "location_text": "School",
    "people_count": 4,
    "urgency": "low",
    "status": "open",
    "notes": "",
    "assigned_to": None,
}
Json = dict[str, Any]


class Device:
    def __init__(self, api: httpx.Client, actor: str) -> None:
        self.api, self.actor, self.id, self.cursor = api, actor, str(uuid4()), 0

    def op(
        self, type: str, entity_id: str, payload: Json, base: int, entity: str = "supply"
    ) -> Json:
        return {
            "op_id": str(uuid4()),
            "device_id": self.id,
            "actor": self.actor,
            "entity": entity,
            "entity_id": entity_id,
            "type": type,
            "payload": payload,
            "base_version": base,
            "created_at": "2026-01-01T10:00:00.000Z",
        }

    def post(self, *ops: Json) -> httpx.Response:
        body = {"device_id": self.id, "ops": ops, "since": self.cursor}
        # Like JSON.stringify, json.dumps escapes broken characters. httpx's json= fails on them.
        headers = {"Content-Type": "application/json"}
        return self.api.post("/sync", content=json.dumps(body), headers=headers)

    def send(self, *ops: Json) -> list[Json]:
        """Syncs without moving the cursor, and returns the results."""
        response = self.post(*ops)
        assert response.status_code == 200, response.text
        results: list[Json] = response.json()["results"]
        return results

    def pull(self) -> dict[str, Json]:
        """Collects every new page. Returns the changed records and conflicts by id."""
        seen: dict[str, Json] = {}
        while True:
            page = self.post().json()
            self.cursor = page["cursor"]
            seen |= {change["record"]["id"]: change["record"] for change in page["changes"]}
            if not page["has_more"]:
                return seen

    def create(self, payload: Json = COTS, entity: str = "supply") -> str:
        entity_id = str(uuid4())
        assert self.send(self.op("create", entity_id, payload, 0, entity))[0]["version"] == 1
        return entity_id

    def edit(self, entity_id: str, base: int, entity: str = "supply", **payload: Any) -> Json:
        return self.send(self.op("update", entity_id, payload, base, entity))[0]

    def resolve(self, conflict: Json, choice: str, version: int, **extra: Any) -> httpx.Response:
        body = {
            "op_id": str(uuid4()),
            "device_id": self.id,
            "actor": self.actor,
            "choice": choice,
            "expected_version": version,
            "expected_incoming_op_id": conflict["incoming_op_id"],
        }
        return self.api.post(f"/conflicts/{conflict['id']}/resolve", json={**body, **extra})


def read(api: httpx.Client, entity_id: str) -> Json:
    """The record as a brand-new device would receive it."""
    return Device(api, "Reader").pull()[entity_id]


def conflicts(api: httpx.Client, status: str = "open") -> list[Json]:
    found: list[Json] = api.get("/conflicts", params={"status": status}).json()
    return found


def audit(api: httpx.Client, entity_id: str, entity: str = "supply") -> Json:
    history: Json = api.get(f"/audit/{entity}/{entity_id}").json()
    return history
