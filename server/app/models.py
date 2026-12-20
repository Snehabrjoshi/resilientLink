"""Database tables. See section 4 of SPEC.md."""

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Identity,
    Index,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    type_annotation_map = {datetime: DateTime(timezone=True)}


class RecordColumns:
    """Columns that requests and supplies share."""

    id: Mapped[UUID] = mapped_column(primary_key=True)
    # none_as_null stores a missing pin as SQL NULL instead of the JSON value null.
    coords: Mapped[dict[str, float] | None] = mapped_column(JSONB(none_as_null=True))
    location_text: Mapped[str]
    notes: Mapped[str]
    version: Mapped[int]
    # Display only. It is the clock of the device that wrote the current version.
    updated_at: Mapped[datetime]
    deleted: Mapped[bool] = mapped_column(default=False)


class Request(RecordColumns, Base):
    __tablename__ = "requests"
    __table_args__ = (CheckConstraint("people_count >= 1", name="people_count_positive"),)

    kind: Mapped[str]
    people_count: Mapped[int]
    urgency: Mapped[str]
    status: Mapped[str]
    assigned_to: Mapped[str | None]


class Supply(RecordColumns, Base):
    __tablename__ = "supplies"
    __table_args__ = (CheckConstraint("quantity_available >= 0", name="quantity_not_negative"),)

    name: Mapped[str]
    unit: Mapped[str]
    quantity_available: Mapped[int]


class Operation(Base):
    """Append-only log. It is also the idempotency table, through its primary key."""

    __tablename__ = "operations"
    __table_args__ = (
        # Also the index used to find later operations on a record.
        UniqueConstraint("entity", "entity_id", "result_version", name="one_operation_per_version"),
    )

    op_id: Mapped[UUID] = mapped_column(primary_key=True)
    # The order operations were processed in. Versions cannot give it, because an
    # operation that changed nothing has no version.
    seq: Mapped[int] = mapped_column(BigInteger, Identity(always=True), unique=True)
    device_id: Mapped[UUID]
    # These are null only for an operation too malformed to read. See engine.log_malformed.
    actor: Mapped[str | None]
    entity: Mapped[str | None]
    entity_id: Mapped[UUID | None]
    type: Mapped[str | None]
    base_version: Mapped[int | None]
    # Display only. Null for resolutions, which are made online and use received_at.
    created_at: Mapped[datetime | None]
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB)
    received_at: Mapped[datetime] = mapped_column(server_default=text("now()"))
    outcome: Mapped[str]
    field_changes: Mapped[dict[str, Any]] = mapped_column(JSONB)
    result_version: Mapped[int | None]
    result: Mapped[dict[str, Any]] = mapped_column(JSONB)
    resolves_conflict_id: Mapped[UUID | None] = mapped_column(
        # use_alter: the two tables refer to each other, so this one is added afterwards.
        ForeignKey(
            "conflicts.id",
            name="operations_resolves_conflict_id_fkey",
            deferrable=True,
            initially="DEFERRED",
            use_alter=True,
        )
    )


def operation_reference() -> Any:
    """Checked at commit, because a conflict and its operation are written together."""
    return mapped_column(ForeignKey("operations.op_id", deferrable=True, initially="DEFERRED"))


class Conflict(Base):
    __tablename__ = "conflicts"
    __table_args__ = (
        Index(
            "one_open_conflict_per_device_and_field",
            "entity",
            "entity_id",
            "field",
            "incoming_device_id",
            unique=True,
            postgresql_where=text("status = 'open'"),
        ),
        CheckConstraint(
            "status IN ('open', 'resolved', 'superseded_by_delete', 'superseded_by_edit')",
            name="known_status",
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    entity: Mapped[str]
    entity_id: Mapped[UUID]
    field: Mapped[str]
    base_value: Mapped[Any] = mapped_column(JSONB, nullable=True)
    incoming_value: Mapped[Any] = mapped_column(JSONB, nullable=True)
    incoming_op_id: Mapped[UUID] = operation_reference()
    incoming_actor: Mapped[str]
    incoming_device_id: Mapped[UUID]
    # The operation that wrote the server value the incoming one clashed with.
    current_op_id: Mapped[UUID] = operation_reference()
    status: Mapped[str] = mapped_column(default="open")
    resolution: Mapped[str | None]
    resolved_by: Mapped[str | None]
    resolved_op_id: Mapped[UUID | None] = operation_reference()
    created_at: Mapped[datetime] = mapped_column(server_default=text("now()"))
    resolved_at: Mapped[datetime | None]


class Change(Base):
    """The feed that each client's cursor reads."""

    __tablename__ = "changes"

    seq: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    entity: Mapped[str]
    entity_id: Mapped[UUID]
