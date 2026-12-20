"""Every row of the tables in section 6 of SPEC.md."""

import pytest

from app.sync.rules import (
    STATUS_RANK,
    Decision,
    decide_delete,
    decide_edit_of_deleted,
    decide_field,
)

A, M, C, R = Decision.APPLY, Decision.MATCH, Decision.CONFLICT, Decision.REJECT
PIN, OTHER_PIN = {"lat": 1.0, "lng": 2.0}, {"lat": 1.0, "lng": 3.0}


@pytest.mark.parametrize(
    ("field", "incoming", "current", "expected"),
    [
        ("notes", "new", "old", A),
        ("location_text", "new", "old", A),
        ("name", "new", "old", A),
        ("notes", "same", "same", M),
        ("quantity_available", 15, 12, C),
        ("quantity_available", 15, 15, C),  # 20 - 5 twice is 10, not 15.
        ("assigned_to", "Alpha", "Bravo", C),
        ("assigned_to", None, "Bravo", C),
        ("assigned_to", "Alpha", "Alpha", M),
        ("people_count", 3, 4, C),
        ("people_count", 3, 3, M),
        ("urgency", "high", "low", C),
        ("urgency", "low", "low", M),
        ("kind", "food", "water", C),
        ("kind", "food", "food", M),
        ("coords", PIN, OTHER_PIN, C),
        ("coords", None, PIN, C),
        ("coords", PIN, dict(PIN), M),
    ],
)
def test_overlapping_edits(field: str, incoming: object, current: object, expected: Decision):
    assert decide_field(field, incoming, current, foreign_change=True) is expected


STATUS_PAIRS = {
    # (incoming, current): decision
    ("open", "open"): M,
    ("open", "assigned"): C,
    ("open", "fulfilled"): C,
    ("open", "cancelled"): C,
    ("assigned", "open"): A,
    ("assigned", "assigned"): M,
    ("assigned", "fulfilled"): C,
    ("assigned", "cancelled"): C,
    ("fulfilled", "open"): A,
    ("fulfilled", "assigned"): A,
    ("fulfilled", "fulfilled"): M,
    ("fulfilled", "cancelled"): C,
    ("cancelled", "open"): A,
    ("cancelled", "assigned"): A,
    ("cancelled", "fulfilled"): C,
    ("cancelled", "cancelled"): M,
}


def test_the_status_table_is_complete():
    assert set(STATUS_PAIRS) == {(a, b) for a in STATUS_RANK for b in STATUS_RANK}


@pytest.mark.parametrize(("pair", "expected"), STATUS_PAIRS.items())
def test_overlapping_status(pair: tuple[str, str], expected: Decision):
    assert decide_field("status", *pair, foreign_change=True) is expected


@pytest.mark.parametrize("pair", STATUS_PAIRS)
def test_a_status_edit_that_is_not_stale_may_move_either_way(pair: tuple[str, str]):
    expected = M if pair[0] == pair[1] else A
    assert decide_field("status", *pair, foreign_change=False) is expected


@pytest.mark.parametrize(
    ("field", "incoming", "current"),
    [("quantity_available", 15, 20), ("kind", "food", "water"), ("coords", None, PIN)],
)
def test_edits_that_do_not_overlap_apply(field: str, incoming: object, current: object):
    assert decide_field(field, incoming, current, foreign_change=False) is A
    assert decide_field(field, current, current, foreign_change=False) is M


@pytest.mark.parametrize(
    ("already_deleted", "foreign", "expected"),
    [
        (False, set(), A),
        (False, {"notes"}, C),  # Any field counts, even one that otherwise merges.
        (False, {"quantity_available"}, C),
        (True, set(), M),
        (True, {"deleted"}, M),
    ],
)
def test_deletes(already_deleted: bool, foreign: set[str], expected: Decision):
    assert decide_delete(already_deleted=already_deleted, foreign_fields=foreign) is expected


def test_edits_of_a_deleted_record():
    assert decide_edit_of_deleted({"deleted"}) is C
    assert decide_edit_of_deleted({"notes"}) is R
    assert decide_edit_of_deleted(set()) is R
