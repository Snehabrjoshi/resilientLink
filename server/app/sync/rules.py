"""Conflict rules from section 6 of SPEC.md. Pure: no database access.

A "foreign change" is a change to a field that another device made after the version
this person was looking at.
"""

from collections.abc import Collection
from enum import Enum, auto
from typing import Any


class Decision(Enum):
    APPLY = auto()
    MATCH = auto()  # The record already has this value, so there is nothing to do.
    CONFLICT = auto()
    REJECT = auto()


# Annoying to lose, not dangerous. Both values stay in the log.
LAST_SYNC_WINS = frozenset({"notes", "location_text", "name"})

STATUS_RANK = {"open": 0, "assigned": 1, "fulfilled": 2, "cancelled": 2}


def decide_field(field: str, incoming: Any, current: Any, *, foreign_change: bool) -> Decision:
    # Checked before equality: two people each taking 5 from 20 both write 15, but 10 remain.
    if field == "quantity_available" and foreign_change:
        return Decision.CONFLICT
    if incoming == current:
        return Decision.MATCH
    if not foreign_change or field in LAST_SYNC_WINS:
        return Decision.APPLY
    if field == "status" and STATUS_RANK[incoming] > STATUS_RANK[current]:
        return Decision.APPLY
    return Decision.CONFLICT


def decide_delete(*, already_deleted: bool, foreign_fields: Collection[str]) -> Decision:
    if already_deleted:
        return Decision.MATCH
    return Decision.CONFLICT if foreign_fields else Decision.APPLY


def decide_edit_of_deleted(foreign_fields: Collection[str]) -> Decision:
    """The editor deserves a say only if someone else deleted it without them knowing."""
    return Decision.CONFLICT if "deleted" in foreign_fields else Decision.REJECT
