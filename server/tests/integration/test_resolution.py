"""Section 9 integration tests for conflict resolution. Numbers refer to SPEC.md."""

from typing import Any

import httpx
import pytest

from tests.integration.device import WATER, Device, audit, conflicts, read


@pytest.fixture
def maya(api: httpx.Client) -> Device:
    return Device(api, "Maya")


@pytest.fixture
def sam(api: httpx.Client) -> Device:
    return Device(api, "Sam")


@pytest.fixture
def cots(maya: Device, sam: Device) -> str:
    """Starts at 40. Maya's 20 landed as version 2; Sam's 5 is in conflict."""
    entity_id = maya.create()
    maya.edit(entity_id, 1, quantity_available=20)
    assert sam.edit(entity_id, 1, quantity_available=5)["outcome"] == "conflicted"
    return entity_id


@pytest.mark.parametrize(
    ("choice", "extra", "quantity", "version"),
    [
        ("incoming", {}, 5, 3),
        ("current", {}, 20, 2),
        ("custom", {"value": 12}, 12, 3),
        ("custom", {"value": 20}, 20, 2),
    ],
)
def test_resolving(
    api: httpx.Client,
    maya: Device,
    cots: str,
    choice: str,
    extra: dict[str, Any],
    quantity: int,
    version: int,
):
    maya.pull()
    (conflict,) = conflicts(api)
    response = maya.resolve(conflict, choice, 2, **extra)
    assert response.status_code == 200, response.text
    record = read(api, cots)
    assert (record["quantity_available"], record["version"]) == (quantity, version)

    closed = maya.pull()[conflict["id"]]  # It reaches clients even if the record is unchanged.
    assert (closed["status"], closed["resolution"], closed["resolved_by"]) == (
        "resolved",
        choice,
        "Maya",
    )
    last = audit(api, cots)["operations"][-1]
    assert (last["type"], last["resolves_conflict_id"]) == ("resolve", conflict["id"])


def test_a_repeated_resolution_returns_the_first_result(api: httpx.Client, maya: Device, cots: str):
    (conflict,) = conflicts(api)
    op_id = {"op_id": "00000000-0000-4000-8000-000000000001"}
    first = maya.resolve(conflict, "incoming", 2, **op_id)
    again = maya.resolve(conflict, "incoming", 2, **op_id)
    assert (again.status_code, again.json()) == (200, first.json())
    assert read(api, cots)["version"] == 3


def test_10_a_stale_expected_version_is_refused(
    api: httpx.Client, maya: Device, sam: Device, cots: str
):
    (conflict,) = conflicts(api)
    sam.edit(cots, 2, notes="moved")
    for choice, extra in (("incoming", {}), ("current", {}), ("custom", {"value": 1})):
        assert maya.resolve(conflict, choice, 2, **extra).status_code == 409
    assert conflicts(api) == [conflict]


def test_11_a_changed_incoming_value_is_refused(
    api: httpx.Client, maya: Device, sam: Device, cots: str
):
    (shown,) = conflicts(api)
    assert sam.edit(cots, 1, quantity_available=3)["conflict_ids"] == [shown["id"]]
    (changed,) = conflicts(api)
    before = (read(api, cots), audit(api, cots))
    assert (changed["incoming_value"], before[0]["version"]) == (3, 2)

    for choice, extra in (("incoming", {}), ("current", {}), ("custom", {"value": 1})):
        assert maya.resolve(shown, choice, 2, **extra).status_code == 409
    assert (read(api, cots), audit(api, cots)) == before
    assert conflicts(api) == [changed]


def assert_superseded(
    api: httpx.Client, viewer: Device, conflict: dict[str, Any], closed_by: str, version: int
):
    received = viewer.pull()[conflict["id"]]
    assert received["status"] == "superseded_by_edit"
    assert received["resolved_op_id"] == closed_by
    assert received["resolved_at"]
    assert received["resolution"] is received["resolved_by"] is None
    for choice, extra in (("incoming", {}), ("current", {}), ("custom", {"value": 1})):
        assert viewer.resolve(conflict, choice, version, **extra).status_code == 409


def test_12_agreement_closes_the_conflict(api: httpx.Client, maya: Device, sam: Device):
    water = maya.create(WATER, "request")
    maya.edit(water, 1, "request", assigned_to="Alpha")
    sam.edit(water, 1, "request", assigned_to="Bravo")
    (conflict,) = conflicts(api)
    maya.pull()

    agreed = sam.edit(water, 1, "request", assigned_to="Alpha")
    assert (agreed["outcome"], agreed["version"]) == ("applied", 2)
    assert_superseded(api, maya, conflict, agreed["op_id"], 2)


def test_13_an_informed_quantity_edit_closes_the_conflict(
    api: httpx.Client, maya: Device, sam: Device, cots: str
):
    (conflict,) = conflicts(api)
    maya.pull()
    # Stale and equal to the current 20. It still conflicts, so the row stays open.
    stale = sam.edit(cots, 1, quantity_available=20)
    assert (stale["outcome"], stale["conflict_ids"]) == ("conflicted", [conflict["id"]])

    informed = sam.edit(cots, 2, quantity_available=18)
    assert (informed["outcome"], informed["version"]) == ("applied", 3)
    assert_superseded(api, maya, conflict, informed["op_id"], 3)


def test_another_devices_conflict_stays_open(
    api: httpx.Client, maya: Device, sam: Device, cots: str
):
    lee = Device(api, "Lee")
    lee.edit(cots, 1, quantity_available=9)
    sam.edit(cots, 2, quantity_available=18)
    assert [conflict["incoming_actor"] for conflict in conflicts(api)] == ["Lee"]


def test_resolving_a_stale_delete(api: httpx.Client, maya: Device, sam: Device, cots: str):
    """Deleting also closes the open quantity conflict."""
    sam.send(sam.op("delete", cots, {}, 1))
    deletion = next(c for c in conflicts(api) if c["field"] == "deleted")
    assert maya.resolve(deletion, "custom", 2, value=True).status_code == 422
    assert maya.resolve(deletion, "incoming", 2).status_code == 200
    assert read(api, cots)["deleted"] is True
    assert [c["field"] for c in conflicts(api, "resolved")] == ["deleted"]
    assert [c["field"] for c in conflicts(api, "superseded_by_delete")] == ["quantity_available"]


def test_restoring_a_deleted_record(api: httpx.Client, maya: Device, sam: Device):
    cots = maya.create()
    maya.send(maya.op("delete", cots, {}, 1))
    sam.edit(cots, 1, quantity_available=30, notes="needed")
    (conflict,) = conflicts(api)
    assert maya.resolve(conflict, "incoming", 2).status_code == 200
    record = read(api, cots)
    assert (
        record["deleted"],
        record["quantity_available"],
        record["notes"],
        record["version"],
    ) == (
        False,
        30,
        "needed",
        3,
    )


def test_invalid_resolutions(api: httpx.Client, maya: Device, cots: str):
    (conflict,) = conflicts(api)
    assert maya.resolve(conflict, "custom", 2, value=-1).status_code == 422
    assert maya.resolve(conflict, "custom", 2).status_code == 422
    assert maya.resolve(conflict, "current", 2, value=3).status_code == 422
    unknown = {**conflict, "id": "00000000-0000-4000-8000-000000000001"}
    assert maya.resolve(unknown, "current", 2).status_code == 404
    assert conflicts(api) == [conflict]
