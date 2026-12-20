"""Section 9 integration tests for /sync. Numbers refer to the list in SPEC.md."""

import threading
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor, wait
from typing import Any
from uuid import uuid4

import httpx
import pytest

from app.models import Supply
from app.sync import engine
from tests.integration.device import COTS, WATER, Device, audit, conflicts, read


@pytest.fixture
def maya(api: httpx.Client) -> Device:
    return Device(api, "Maya")


@pytest.fixture
def sam(api: httpx.Client) -> Device:
    return Device(api, "Sam")


def test_01_the_same_op_sent_twice_is_applied_once(api: httpx.Client, maya: Device):
    cots = maya.create()
    op = maya.op("update", cots, {"quantity_available": 30}, 1)
    first = maya.send(op)
    assert maya.send(op) == first
    # Also within one batch, as if a client had queued it twice.
    assert maya.send(op, op) == first * 2
    assert read(api, cots)["version"] == 2
    assert len(audit(api, cots)["operations"]) == 2


def test_02_edits_to_different_fields_both_land(api: httpx.Client, maya: Device, sam: Device):
    cots = maya.create()
    maya.edit(cots, 1, quantity_available=30)
    assert sam.edit(cots, 1, notes="blue")["outcome"] == "applied"
    assert read(api, cots) | {"quantity_available": 30, "notes": "blue", "version": 3} == read(
        api, cots
    )


@pytest.mark.parametrize("sams_value", [5, 20])  # 20 is equal to Maya's, and still conflicts.
def test_03_quantity_edits_conflict(api: httpx.Client, maya: Device, sam: Device, sams_value: int):
    cots = maya.create()
    maya.edit(cots, 1, quantity_available=20)
    result = sam.edit(cots, 1, quantity_available=sams_value)
    assert (result["outcome"], result["version"], result["applied_fields"]) == ("conflicted", 2, [])

    assert read(api, cots)["quantity_available"] == 20
    (conflict,) = conflicts(api)
    assert conflict["id"] == result["conflict_ids"][0]
    assert (conflict["base_value"], conflict["incoming_value"]) == (40, sams_value)
    assert conflict["incoming_actor"] == "Sam"
    assert [op["payload"] for op in audit(api, cots)["operations"][1:]] == [
        {"quantity_available": 20},
        {"quantity_available": sams_value},
    ]


def test_04_fifty_offline_edits_replay_in_order(api: httpx.Client, maya: Device):
    cots = maya.create()
    ops = [maya.op("update", cots, {"quantity_available": n}, 1) for n in range(50)]
    assert {result["outcome"] for result in maya.send(*ops)} == {"applied"}
    assert read(api, cots)["quantity_available"] == 49
    assert read(api, cots)["version"] == 51
    assert conflicts(api) == []


def test_05_a_failure_mid_batch_leaves_no_trace(
    api: httpx.Client, maya: Device, monkeypatch: pytest.MonkeyPatch
):
    cots = maya.create()
    before = read(api, cots)
    ops = [maya.op("update", cots, {"quantity_available": n}, 1) for n in (30, 20, 10)]
    real_apply = engine.apply

    def fail_on_second(session: Any, op: Any) -> Any:
        if str(op.op_id) == ops[1]["op_id"]:
            raise RuntimeError("injected")
        return real_apply(session, op)

    with monkeypatch.context() as patch:
        patch.setattr(engine, "apply", fail_on_second)
        assert maya.post(*ops).status_code == 500
    assert read(api, cots) == before
    assert len(audit(api, cots)["operations"]) == 1

    assert [result["outcome"] for result in maya.send(*ops)] == ["applied"] * 3
    assert read(api, cots)["quantity_available"] == 10


def test_06_an_invalid_op_does_not_stop_the_batch(api: httpx.Client, maya: Device):
    cots = maya.create()
    bad = maya.op("update", cots, {"quantity_available": -1}, 1)
    good = maya.op("update", cots, {"notes": "ok"}, 1)
    results = maya.send(bad, good)
    assert [result["outcome"] for result in results] == ["rejected", "applied"]
    assert "quantity_available" in results[0]["reason"]
    assert maya.send(bad) == results[:1]  # A rejection is final, and is also idempotent.


def test_07_a_conflicting_and_a_clean_field_give_partial(
    api: httpx.Client, maya: Device, sam: Device
):
    cots = maya.create()
    maya.edit(cots, 1, quantity_available=20)
    result = sam.edit(cots, 1, quantity_available=5, location_text="Hall")
    assert (result["outcome"], result["version"]) == ("partial", 3)
    assert result["applied_fields"] == ["location_text"]
    assert read(api, cots)["quantity_available"] == 20


def test_08_truly_concurrent_conflicting_edits(api: httpx.Client, maya: Device, sam: Device):
    for _ in range(20):
        cots = maya.create()
        barrier = threading.Barrier(2)

        def edit(device: Device, barrier: threading.Barrier = barrier, cots: str = cots) -> str:
            op = device.op("update", cots, {"quantity_available": 7}, 1)
            barrier.wait()
            outcome: str = device.send(op)[0]["outcome"]
            return outcome

        with ThreadPoolExecutor(2) as pool:
            assert sorted(pool.map(edit, [maya, sam])) == ["applied", "conflicted"]
        assert read(api, cots)["version"] == 2


def missed_changes(api: httpx.Client, patch: pytest.MonkeyPatch) -> set[str]:
    """Sam pulls while Maya's write has its feed number but has not committed."""
    maya, sam = Device(api, "Maya"), Device(api, "Sam")
    written, release = threading.Event(), threading.Event()
    real_read_feed = engine.read_feed
    mayas = maya.op("create", str(uuid4()), COTS, 0)
    sams = sam.op("create", str(uuid4()), COTS, 0)

    def slow_for_maya(session: Any, since: int) -> Any:
        page = real_read_feed(session, since)
        if session.get(Supply, mayas["entity_id"]) and not written.is_set():
            written.set()
            release.wait(10)
        return page

    patch.setattr(engine, "read_feed", slow_for_maya)
    with ThreadPoolExecutor(2) as pool:
        slow = pool.submit(maya.send, mayas)
        assert written.wait(10)

        def write_and_pull() -> set[str]:
            sam.send(sams)
            return set(sam.pull())

        fast = pool.submit(write_and_pull)
        wait([fast], timeout=1)  # With the lock, it cannot finish until Maya commits.
        release.set()
        slow.result()
        received = fast.result() | set(sam.pull())
    return {mayas["entity_id"], sams["entity_id"]} - received


def test_09_a_pull_during_a_slow_write_misses_nothing(
    api: httpx.Client, monkeypatch: pytest.MonkeyPatch
):
    assert missed_changes(api, monkeypatch) == set()


def test_09b_without_the_lock_the_same_schedule_does_miss_a_change(
    api: httpx.Client, monkeypatch: pytest.MonkeyPatch
):
    """Shows that test 9 can fail, and what the lock is for."""
    monkeypatch.setattr(engine, "take_lock", lambda session: None)
    assert len(missed_changes(api, monkeypatch)) == 1


# --- Deletes ---


def test_a_stale_delete_conflicts_and_a_fresh_one_applies(
    api: httpx.Client, maya: Device, sam: Device
):
    cots = maya.create()
    maya.edit(cots, 1, notes="still needed")
    (stale,) = sam.send(sam.op("delete", cots, {}, 1))
    assert stale["outcome"] == "conflicted"
    (conflict,) = conflicts(api)
    assert (conflict["field"], conflict["base_value"], conflict["incoming_value"]) == (
        "deleted",
        False,
        True,
    )
    assert read(api, cots)["deleted"] is False

    (fresh,) = maya.send(maya.op("delete", cots, {}, 2))
    assert (fresh["outcome"], fresh["version"]) == ("applied", 3)
    assert conflicts(api) == []
    assert conflicts(api, "superseded_by_delete")[0]["id"] == conflict["id"]

    (again,) = sam.send(sam.op("delete", cots, {}, 1))
    assert (again["outcome"], again["version"]) == ("applied", 3)


def test_edits_to_a_deleted_record_merge_into_one_conflict(
    api: httpx.Client, maya: Device, sam: Device
):
    cots = maya.create()
    maya.send(maya.op("delete", cots, {}, 1))
    first = sam.edit(cots, 1, quantity_available=30, notes="a")
    second = sam.edit(cots, 1, notes="b")
    assert first["outcome"] == second["outcome"] == "conflicted"
    assert first["conflict_ids"] == second["conflict_ids"]
    (conflict,) = conflicts(api)
    assert conflict["incoming_value"] == {"quantity_available": 30, "notes": "b"}

    # The device that deleted it knew, so its own edit is simply invalid.
    assert maya.edit(cots, 1, notes="x")["outcome"] == "rejected"
    assert sam.edit(cots, 2, notes="x")["outcome"] == "rejected"


# --- Validation ---


def change(**fields: Any) -> Callable[[dict[str, Any]], dict[str, Any]]:
    return lambda op: {**op, **fields}


@pytest.mark.parametrize(
    "spoil",
    [
        change(entity="shelter"),
        change(type="resolve"),
        change(type="create"),
        change(entity_id=str(uuid4())),
        change(entity_id="not a uuid"),
        change(base_version=2),
        change(base_version=-1),
        change(device_id=str(uuid4())),
        change(actor=""),
        change(created_at="yesterday"),
        change(created_at="0001-01-01T00:00:00+14:00"),
        change(extra=1),
        change(payload={}),
        change(payload=[]),
        change(payload={"unit": "boxes"}),
        change(payload={"quantity_available": "5"}),
        change(payload={"quantity_available": 2**40}),
        change(payload={"people_count": 1}),
        change(payload={"version": 9}),
        change(payload={"coords": {"lat": 1}}),
        change(payload={"notes": "null \x00 character"}),
        change(payload={"notes": "lone surrogate \ud800"}),
        change(payload={"bad \x00 \ud800 key": 1}),
        change(entity="\x00"),
        change(type="delete", payload={"notes": "x"}),
    ],
)
def test_invalid_ops_are_rejected_and_change_nothing(
    api: httpx.Client, maya: Device, spoil: Callable[[dict[str, Any]], dict[str, Any]]
):
    cots = maya.create()
    before = read(api, cots)
    op = spoil(maya.op("update", cots, {"notes": "ok"}, 1))
    (result,) = maya.send(op)
    assert result["outcome"] == "rejected"
    assert result["reason"]
    assert read(api, cots) == before


@pytest.mark.parametrize(
    "envelope",
    [
        {"ops": [{"op_id": "nope"}]},
        {"ops": [{}]},
        {"ops": [{"op_id": str(uuid4())}] * 101},
        {"since": -1},
        {"device_id": "nope"},
        {"extra": 1},
    ],
)
def test_a_bad_envelope_is_refused(api: httpx.Client, envelope: dict[str, Any]):
    body = {"device_id": str(uuid4()), "ops": [], "since": 0, **envelope}
    assert api.post("/sync", json=body).status_code == 422


def test_requests_use_the_same_engine(api: httpx.Client, maya: Device, sam: Device):
    water = maya.create(WATER, "request")
    maya.edit(water, 1, "request", status="assigned", assigned_to="Team Alpha")
    result = sam.edit(water, 1, "request", status="fulfilled", assigned_to="Team Bravo")
    assert (result["outcome"], result["applied_fields"]) == ("partial", ["status"])
    assert read(api, water) | {"status": "fulfilled", "assigned_to": "Team Alpha"} == read(
        api, water
    )


def test_the_feed_is_paged(api: httpx.Client, maya: Device, sam: Device):
    cots = maya.create()
    for start in range(0, 600, 100):
        ops = [maya.op("update", cots, {"quantity_available": start + n}, 1) for n in range(100)]
        maya.send(*ops)
    first = sam.post().json()
    assert (first["cursor"], first["has_more"], len(first["changes"])) == (500, True, 1)
    assert sam.pull()[cots]["version"] == 601
    assert sam.cursor == 601
    assert sam.pull() == {}
