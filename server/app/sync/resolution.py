"""Resolving a conflict, following section 7 of SPEC.md."""

from typing import Any
from uuid import UUID

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models import Conflict
from app.schemas import OperationResult, ResolveRequest
from app.sync.engine import (
    Effect,
    Rejected,
    field_values,
    find_record,
    finish,
    mark_deleted,
    set_field,
    stored_result,
    take_lock,
    validate_fields,
)


class UnknownConflict(Exception):
    pass


class Stale(Exception):
    """The conflict or record is no longer what the person was shown."""


def resolve(session: Session, conflict_id: UUID, body: ResolveRequest) -> OperationResult:
    take_lock(session)
    # First, so a retry after a lost response succeeds although the conflict is now closed.
    stored = stored_result(session, body.op_id)
    if stored:
        return stored

    conflict = session.get(Conflict, conflict_id)
    if conflict is None:
        raise UnknownConflict
    record = find_record(session, conflict.entity, conflict.entity_id)
    assert record is not None  # Records are never removed, only marked deleted.

    # Checked for every choice. Keeping the current value also dismisses the incoming
    # one, so the person must have seen the latest of both.
    if conflict.status != "open":
        raise Stale("This conflict is already closed.")
    if record.version != body.expected_version:
        raise Stale("The record has changed since you opened this conflict.")
    if conflict.incoming_op_id != body.expected_incoming_op_id:
        raise Stale("The incoming value has changed since you opened this conflict.")

    effect = Effect(record)
    value = chosen_value(conflict, body)
    if body.choice != "current":
        if conflict.field != "deleted":
            valid = validate_fields(
                conflict.entity,
                {**field_values(conflict.entity, record), conflict.field: value},
            )
            set_field(effect, conflict.field, valid[conflict.field])
        elif value is True:
            mark_deleted(session, effect, body.op_id)
        else:  # An edit to a deleted record: restore it, then apply the edit.
            set_field(effect, "deleted", False)
            for name, edited in value.items():
                set_field(effect, name, edited)

    # After mark_deleted, which closes every open conflict on the record, this one too.
    conflict.status = "resolved"
    conflict.resolution = body.choice
    conflict.resolved_by = body.actor
    conflict.resolved_op_id = body.op_id
    conflict.resolved_at = func.now()
    if conflict not in effect.closed:
        effect.closed.append(conflict)

    return finish(
        session,
        effect,
        op_id=body.op_id,
        device_id=body.device_id,
        actor=body.actor,
        type="resolve",
        base_version=body.expected_version,
        created_at=None,
        payload={"field": conflict.field, "choice": body.choice, "value": value},
        resolves_conflict_id=conflict.id,
    )


def chosen_value(conflict: Conflict, body: ResolveRequest) -> Any:
    has_value = "value" in body.model_fields_set  # Null is a valid value for some fields.
    if body.choice != "custom":
        if has_value:
            raise Rejected("only a custom choice takes a value")
        return conflict.incoming_value if body.choice == "incoming" else None
    if conflict.field == "deleted":
        raise Rejected("a deletion conflict has no custom value")
    if not has_value:
        raise Rejected("a custom choice needs a value")
    return body.value
