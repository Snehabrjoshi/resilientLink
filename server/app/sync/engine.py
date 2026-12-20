"""Applies operations, following section 5 of SPEC.md.

The caller owns the transaction. Everything here runs after take_lock, so no other
writer can change a record between a version check and the write that relies on it.
"""

import json
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal
from uuid import UUID, uuid4

from pydantic import ValidationError
from sqlalchemy import Select, func, select, text
from sqlalchemy.orm import Session

from app.models import Change, Conflict, Operation, Request, Supply
from app.schemas import (
    ChangeOut,
    OperationIn,
    OperationResult,
    RequestFields,
    SupplyFields,
    SyncRequest,
    SyncResponse,
    timestamp,
)
from app.sync import rules
from app.sync.rules import Decision

Record = Request | Supply

TABLES: dict[str, type[Record]] = {"request": Request, "supply": Supply}
FIELDS: dict[str, type[RequestFields] | type[SupplyFields]] = {
    "request": RequestFields,
    "supply": SupplyFields,
}

LOCK_KEY = 20261219  # Any fixed number, as long as every writer uses the same one.
FEED_PAGE = 500


class Rejected(Exception):
    """The operation can never succeed. Raise it before writing anything."""


@dataclass
class Effect:
    """What one operation did. It becomes the log row, the result and the feed rows."""

    record: Record
    field_changes: dict[str, dict[str, Any]] = field(default_factory=dict)
    conflicts: list[Conflict] = field(default_factory=list)  # Created or updated.
    closed: list[Conflict] = field(default_factory=list)

    @property
    def outcome(self) -> str:
        if not self.conflicts:
            return "applied"
        return "partial" if self.field_changes else "conflicted"


def take_lock(session: Session) -> None:
    """Must be the first statement of the transaction. Released at commit or rollback.

    It makes version checks safe, and makes changes.seq commit in order, so a cursor
    can never move past a row that has not been committed yet.
    """
    session.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": LOCK_KEY})


def sync(session: Session, envelope: SyncRequest) -> SyncResponse:
    take_lock(session)
    results = [process(session, envelope.device_id, raw) for raw in envelope.ops]
    changes, cursor, has_more = read_feed(session, envelope.since)
    return SyncResponse(results=results, changes=changes, cursor=cursor, has_more=has_more)


def process(session: Session, device_id: UUID, raw: dict[str, Any]) -> OperationResult:
    op_id = UUID(str(raw["op_id"]))
    stored = stored_result(session, op_id)
    if stored:
        return stored

    try:
        op = OperationIn.model_validate(raw)
    except ValidationError as error:
        return log_malformed(session, op_id, device_id, raw, describe(error))

    try:
        if op.device_id != device_id:
            raise Rejected("device_id does not match the device that is syncing")
        effect = apply(session, op)
    except Rejected as error:
        return log_rejected(session, op, str(error))
    return finish(
        session,
        effect,
        op_id=op.op_id,
        device_id=op.device_id,
        actor=op.actor,
        type=op.type,
        base_version=op.base_version,
        created_at=op.created_at,
        payload=op.payload,
    )


def stored_result(session: Session, op_id: UUID) -> OperationResult | None:
    result = session.scalar(select(Operation.result).where(Operation.op_id == op_id))
    return OperationResult.model_validate(result) if result else None


# --- Applying one operation ---


def apply(session: Session, op: OperationIn) -> Effect:
    if op.entity not in TABLES:
        raise Rejected(f"unknown entity: {op.entity}")
    record = find_record(session, op.entity, op.entity_id)
    if op.base_version > (record.version if record else 0):
        raise Rejected("base_version is newer than the server's version")

    if op.type == "create":
        return create(session, op, record)
    if record is None:
        raise Rejected(f"this {op.entity} does not exist")
    if op.type == "update":
        return update(session, op, record)
    return delete(session, op, record)


def find_record(session: Session, entity: str, entity_id: UUID) -> Record | None:
    if entity == "request":
        return session.get(Request, entity_id)
    return session.get(Supply, entity_id)


def create(session: Session, op: OperationIn, existing: Record | None) -> Effect:
    if existing:
        raise Rejected(f"this {op.entity} already exists")
    values = validate_fields(op.entity, op.payload)
    record = TABLES[op.entity](id=op.entity_id, version=0, deleted=False, **values)
    record.updated_at = op.created_at
    session.add(record)
    # finish() raises the version to 1, as it does for any other change.
    return Effect(record, {name: {"from": None, "to": value} for name, value in values.items()})


def update(session: Session, op: OperationIn, record: Record) -> Effect:
    if not op.payload:
        raise Rejected("an update must change at least one field")
    # The stored record is valid, so any error comes from the payload.
    merged = validate_fields(op.entity, {**field_values(op.entity, record), **op.payload})
    payload = {name: merged[name] for name in op.payload}
    if isinstance(record, Supply) and payload.get("unit", record.unit) != record.unit:
        raise Rejected("unit cannot change after creation")

    foreign = foreign_fields(session, op)
    effect = Effect(record)

    if record.deleted:
        if rules.decide_edit_of_deleted(foreign) is Decision.REJECT:
            raise Rejected("this record was deleted")
        effect.conflicts.append(open_conflict(session, op, "deleted", payload))
        return effect

    settled = []  # Fields that were applied or already matched.
    for name, incoming in payload.items():
        current = getattr(record, name)
        decision = rules.decide_field(name, incoming, current, foreign_change=name in foreign)
        if decision is Decision.CONFLICT:
            effect.conflicts.append(open_conflict(session, op, name, incoming))
            continue
        settled.append(name)
        if decision is Decision.APPLY:
            set_field(effect, name, incoming)

    # The author has moved on, so their old value must not stay on offer.
    effect.closed = close_conflicts(
        session,
        record,
        "superseded_by_edit",
        op.op_id,
        Conflict.incoming_device_id == op.device_id,
        Conflict.field.in_(settled),
    )
    return effect


def delete(session: Session, op: OperationIn, record: Record) -> Effect:
    if op.payload:
        raise Rejected("a delete must have an empty payload")
    decision = rules.decide_delete(
        already_deleted=record.deleted, foreign_fields=foreign_fields(session, op)
    )
    effect = Effect(record)
    if decision is Decision.CONFLICT:
        effect.conflicts.append(open_conflict(session, op, "deleted", True))
    elif decision is Decision.APPLY:
        mark_deleted(session, effect, op.op_id)
    return effect


def mark_deleted(session: Session, effect: Effect, op_id: UUID) -> None:
    set_field(effect, "deleted", True)
    effect.closed += close_conflicts(session, effect.record, "superseded_by_delete", op_id)


def set_field(effect: Effect, name: str, value: Any) -> None:
    current = getattr(effect.record, name)
    if current != value:
        effect.field_changes[name] = {"from": current, "to": value}
        setattr(effect.record, name, value)


def validate_fields(entity: str, values: Mapping[str, Any]) -> dict[str, Any]:
    try:
        return FIELDS[entity].model_validate(values).model_dump()
    except ValidationError as error:
        raise Rejected(describe(error)) from error


def describe(error: ValidationError) -> str:
    problems = error.errors(include_url=False, include_input=False, include_context=False)
    reason = "; ".join(f"{'.'.join(map(str, p['loc']))}: {p['msg']}" for p in problems)
    # The reason can name a field the client invented, so make sure it can be stored.
    return reason.encode("ascii", "backslashreplace").decode().replace("\x00", "?")


# --- What happened since base_version ---


def operations_after(op: OperationIn) -> Select[UUID, dict[str, Any]]:
    """Operations that changed this record after op's base_version, oldest first."""
    return (
        select(Operation.op_id, Operation.field_changes)
        .where(Operation.entity == op.entity, Operation.entity_id == op.entity_id)
        .where(Operation.result_version > op.base_version)
        .order_by(Operation.result_version)
    )


def foreign_fields(session: Session, op: OperationIn) -> set[str]:
    """Fields another device changed after op's base_version.

    The device's own writes do not count: several offline edits to one record carry the
    same base_version, so the second would otherwise conflict with the first.
    """
    rows = session.execute(operations_after(op).where(Operation.device_id != op.device_id))
    return {name for row in rows for name in row.field_changes}


# --- Conflicts ---


def new_conflict_id() -> UUID:
    return uuid4()


def open_conflict(session: Session, op: OperationIn, name: str, incoming: Any) -> Conflict:
    """Creates a conflict, or updates the one this device already has open on the field."""
    later = session.execute(operations_after(op)).all()
    changing = [change for change in later if name in change.field_changes]
    conflict = session.scalar(
        select(Conflict).where(
            Conflict.entity_id == op.entity_id,
            Conflict.entity == op.entity,
            Conflict.field == name,
            Conflict.incoming_device_id == op.device_id,
            Conflict.status == "open",
        )
    )
    if conflict is None:
        conflict = Conflict(
            id=new_conflict_id(),
            entity=op.entity,
            entity_id=op.entity_id,
            field=name,
            incoming_device_id=op.device_id,
            status="open",
        )
        session.add(conflict)
    elif isinstance(conflict.incoming_value, dict) and name == "deleted" and op.type == "update":
        # Several edits to a deleted record are offered as one, with the newest values.
        incoming = {**conflict.incoming_value, **incoming}

    # The value at base_version. A stale delete has no earlier change to "deleted" itself.
    conflict.base_value = changing[0].field_changes[name]["from"] if changing else False
    conflict.incoming_value = incoming
    conflict.incoming_op_id = op.op_id
    conflict.incoming_actor = op.actor
    conflict.current_op_id = (changing or later)[-1].op_id
    return conflict


def close_conflicts(
    session: Session, record: Record, status: str, op_id: UUID, *conditions: Any
) -> list[Conflict]:
    entity = entity_name(record)
    conflicts = session.scalars(
        select(Conflict)
        .where(Conflict.entity == entity, Conflict.entity_id == record.id)
        .where(Conflict.status == "open", *conditions)
        .order_by(Conflict.created_at, Conflict.field)
    ).all()
    for conflict in conflicts:
        conflict.status = status
        conflict.resolved_op_id = op_id
        conflict.resolved_at = func.now()
    return list(conflicts)


# --- Writing the log and the feed ---


def finish(
    session: Session,
    effect: Effect,
    *,
    op_id: UUID,
    device_id: UUID,
    actor: str,
    type: str,
    base_version: int,
    created_at: datetime | None,
    payload: dict[str, Any],
    resolves_conflict_id: UUID | None = None,
) -> OperationResult:
    """Raises the version once if anything changed, then writes the log and feed rows."""
    record = effect.record
    entity = entity_name(record)
    changed = bool(effect.field_changes)
    if changed:
        record.version += 1
        record.updated_at = created_at or func.now()
        session.add(Change(entity=entity, entity_id=record.id))
    for conflict in [*effect.conflicts, *effect.closed]:
        session.add(Change(entity="conflict", entity_id=conflict.id))

    result = OperationResult.model_validate(
        {
            "op_id": op_id,
            "outcome": effect.outcome,
            "version": record.version,
            "applied_fields": list(effect.field_changes),
            "conflict_ids": [conflict.id for conflict in effect.conflicts],
        }
    )
    session.add(
        Operation(
            op_id=op_id,
            device_id=device_id,
            actor=actor,
            entity=entity,
            entity_id=record.id,
            type=type,
            base_version=base_version,
            created_at=created_at,
            payload=payload,
            outcome=effect.outcome,
            field_changes=effect.field_changes,
            result_version=record.version if changed else None,
            result=result.model_dump(mode="json"),
            resolves_conflict_id=resolves_conflict_id,
        )
    )
    session.flush()
    return result


def log_rejected(session: Session, op: OperationIn, reason: str) -> OperationResult:
    record = find_record(session, op.entity, op.entity_id) if op.entity in TABLES else None
    result = OperationResult(
        op_id=op.op_id,
        outcome="rejected",
        version=record.version if record else None,
        reason=reason,
    )
    session.add(
        Operation(
            op_id=op.op_id,
            device_id=op.device_id,
            actor=op.actor,
            entity=op.entity,
            entity_id=op.entity_id,
            type=op.type,
            base_version=op.base_version,
            created_at=op.created_at,
            payload=as_text(op.payload),
            outcome="rejected",
            field_changes={},
            result=result.model_dump(mode="json"),
        )
    )
    session.flush()
    return result


def log_malformed(
    session: Session, op_id: UUID, device_id: UUID, raw: dict[str, Any], reason: str
) -> OperationResult:
    """Records an operation whose own columns cannot be trusted."""
    result = OperationResult(op_id=op_id, outcome="rejected", reason=reason)
    session.add(
        Operation(
            op_id=op_id,
            device_id=device_id,
            payload=as_text(raw),
            outcome="rejected",
            field_changes={},
            result=result.model_dump(mode="json"),
        )
    )
    session.flush()
    return result


def as_text(value: Any) -> dict[str, str]:
    """Rejected input is stored as JSON text. It can contain values that a jsonb column
    refuses, and that error would roll back the batch on every retry, forever."""
    return {"rejected_json": json.dumps(value)}


def read_feed(session: Session, since: int) -> tuple[list[ChangeOut], int, bool]:
    """The current state of everything in the next page of the feed."""
    session.flush()
    rows = session.execute(
        select(Change.seq, Change.entity, Change.entity_id)
        .where(Change.seq > since)
        .order_by(Change.seq)
        .limit(FEED_PAGE + 1)
    ).all()
    page = rows[:FEED_PAGE]
    ids: dict[str, set[UUID]] = {}
    for row in page:
        ids.setdefault(row.entity, set()).add(row.entity_id)

    records: list[Record] = [
        *session.scalars(select(Request).where(Request.id.in_(ids.get("request", ())))),
        *session.scalars(select(Supply).where(Supply.id.in_(ids.get("supply", ())))),
    ]
    changes = [ChangeOut(entity=entity_name(record), record=state(record)) for record in records]
    for conflict in session.scalars(
        select(Conflict).where(Conflict.id.in_(ids.get("conflict", ())))
    ):
        changes.append(ChangeOut(entity="conflict", record=conflict_state(conflict)))
    return changes, page[-1].seq if page else since, len(rows) > FEED_PAGE


# --- Shapes sent to clients ---


def entity_name(record: Record) -> Literal["request", "supply"]:
    return "request" if isinstance(record, Request) else "supply"


def field_values(entity: str, record: Record) -> dict[str, Any]:
    return {name: getattr(record, name) for name in FIELDS[entity].model_fields}


def state(record: Record) -> dict[str, Any]:
    return {
        **field_values(entity_name(record), record),
        "id": record.id,
        "version": record.version,
        "updated_at": timestamp(record.updated_at),
        "deleted": record.deleted,
    }


def conflict_state(conflict: Conflict) -> dict[str, Any]:
    columns = {column.key: getattr(conflict, column.key) for column in Conflict.__table__.columns}
    for name in ("created_at", "resolved_at"):
        columns[name] = timestamp(columns[name])
    return columns
