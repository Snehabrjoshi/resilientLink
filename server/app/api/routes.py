"""Thin HTTP routes. The logic is in app/sync."""

from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_session
from app.models import Conflict, Operation
from app.schemas import OperationResult, ResolveRequest, SyncRequest, SyncResponse, timestamp
from app.sync import engine, resolution

router = APIRouter()
DbSession = Annotated[Session, Depends(get_session)]


@router.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@router.post("/sync")
def sync(envelope: SyncRequest, session: DbSession) -> SyncResponse:
    # One transaction: an unexpected error rolls back the whole batch and returns 500,
    # which the client can safely retry.
    with session.begin():
        return engine.sync(session, envelope)


@router.get("/conflicts")
def list_conflicts(
    session: DbSession,
    status: Literal["open", "resolved", "superseded_by_delete", "superseded_by_edit"] = "open",
) -> list[dict[str, Any]]:
    query = select(Conflict).where(Conflict.status == status).order_by(Conflict.created_at)
    return [engine.conflict_state(conflict) for conflict in session.scalars(query)]


@router.post("/conflicts/{conflict_id}/resolve")
def resolve(conflict_id: UUID, body: ResolveRequest, session: DbSession) -> OperationResult:
    try:
        with session.begin():
            return resolution.resolve(session, conflict_id, body)
    except resolution.UnknownConflict:
        raise HTTPException(404, "No such conflict.") from None
    except resolution.Stale as error:
        raise HTTPException(409, str(error)) from None
    except engine.Rejected as error:
        raise HTTPException(422, str(error)) from None


@router.get("/audit/{entity}/{entity_id}")
def audit(
    entity: Literal["request", "supply"], entity_id: UUID, session: DbSession
) -> dict[str, Any]:
    operations = session.scalars(
        select(Operation)
        .where(Operation.entity == entity, Operation.entity_id == entity_id)
        .order_by(Operation.seq)
    )
    conflicts = session.scalars(
        select(Conflict)
        .where(Conflict.entity == entity, Conflict.entity_id == entity_id)
        .order_by(Conflict.created_at)
    )
    return {
        "operations": [operation_state(operation) for operation in operations],
        "conflicts": [engine.conflict_state(conflict) for conflict in conflicts],
    }


def operation_state(operation: Operation) -> dict[str, Any]:
    return {
        "op_id": operation.op_id,
        "type": operation.type,
        "actor": operation.actor,
        "device_id": operation.device_id,
        "base_version": operation.base_version,
        "created_at": timestamp(operation.created_at),
        "received_at": timestamp(operation.received_at),
        "payload": operation.payload,
        "outcome": operation.outcome,
        "reason": operation.result["reason"],
        "field_changes": operation.field_changes,
        "result_version": operation.result_version,
        "conflict_ids": operation.result["conflict_ids"],
        "resolves_conflict_id": operation.resolves_conflict_id,
    }
