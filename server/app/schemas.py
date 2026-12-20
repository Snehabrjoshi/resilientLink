"""What the API accepts and returns."""

from datetime import UTC, datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
)

MAX_INTEGER = 2_147_483_647  # The largest value a Postgres integer column holds.


def storable(value: str) -> str:
    """Refuses text that is valid in JSON but that Postgres cannot store: null characters
    and halves of surrogate pairs. The database error would otherwise block the queue."""
    if "\x00" in value or any("\ud800" <= character <= "\udfff" for character in value):
        raise ValueError("contains a character that cannot be stored")
    return value


Text = Annotated[str, AfterValidator(storable)]
FilledText = Annotated[str, StringConstraints(min_length=1), AfterValidator(storable)]
Actor = Annotated[FilledText, StringConstraints(max_length=100)]


def within_range(value: datetime) -> datetime:
    """Keeps a broken clock from producing a time that cannot be converted to UTC."""
    if not 1970 <= value.year <= 9000:
        raise ValueError("year must be from 1970 to 9000")
    return value


ClientTime = Annotated[AwareDatetime, AfterValidator(within_range)]


class Strict(BaseModel):
    """No unknown fields."""

    model_config = ConfigDict(extra="forbid")


class StrictFields(BaseModel):
    """No unknown fields and no type conversion, so "5" is not accepted as 5."""

    model_config = ConfigDict(extra="forbid", strict=True)


class Coords(StrictFields):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)


class RequestFields(StrictFields):
    kind: Literal["water", "food", "shelter", "medical", "transport"]
    coords: Coords | None
    location_text: Text
    people_count: int = Field(ge=1, le=MAX_INTEGER)
    urgency: Literal["low", "medium", "high"]
    status: Literal["open", "assigned", "fulfilled", "cancelled"]
    notes: Text
    assigned_to: Text | None


class SupplyFields(StrictFields):
    name: FilledText
    unit: FilledText
    quantity_available: int = Field(ge=0, le=MAX_INTEGER)
    coords: Coords | None
    location_text: Text
    notes: Text


class OperationIn(Strict):
    """One operation. The payload is checked later, against the entity's fields."""

    op_id: UUID
    device_id: UUID
    actor: Actor
    entity: Text
    entity_id: UUID
    type: Literal["create", "update", "delete"]
    payload: dict[str, Any]
    base_version: int = Field(ge=0, le=MAX_INTEGER)
    created_at: ClientTime


class SyncRequest(Strict):
    """The envelope. It is strict, but each op is validated separately in the engine, so
    one bad op cannot fail the whole batch. Only an unusable op_id is an envelope error."""

    device_id: UUID
    ops: list[dict[str, Any]] = Field(max_length=100)
    since: int = Field(ge=0, le=2**63 - 1)

    @field_validator("ops")
    @classmethod
    def ops_have_ids(cls, ops: list[dict[str, Any]]) -> list[dict[str, Any]]:
        for op in ops:
            UUID(str(op.get("op_id")))  # Raises ValueError, which Pydantic reports.
        return ops


class OperationResult(BaseModel):
    op_id: UUID
    outcome: Literal["applied", "partial", "conflicted", "rejected"]
    # The record's version afterwards. Null if there is no such record.
    version: int | None = None
    # Fields this operation changed. A field that already matched is in neither this
    # list nor a conflict.
    applied_fields: list[str] = []
    conflict_ids: list[UUID] = []
    reason: str | None = None


class ChangeOut(BaseModel):
    entity: Literal["request", "supply", "conflict"]
    record: dict[str, Any]


class SyncResponse(BaseModel):
    results: list[OperationResult]
    changes: list[ChangeOut]
    cursor: int
    has_more: bool


class ResolveRequest(Strict):
    op_id: UUID
    device_id: UUID
    actor: Actor
    choice: Literal["incoming", "current", "custom"]
    value: Any = None
    expected_version: int
    expected_incoming_op_id: UUID


def timestamp(value: datetime | None) -> str | None:
    """The same format as JavaScript's toISOString, so clients can sort them as text."""
    if value is None:
        return None
    return value.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
