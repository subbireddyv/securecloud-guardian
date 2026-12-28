from datetime import datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query
from sqlalchemy import text

from app.access import Admin, Role, ServicesDep
from app.audit import audit
from app.errors import ApiError
from app.invites import create_invite
from app.messages import Message

router = APIRouter(prefix="/api")

AUDIT_PAGE = 100


class InviteRequest(Message):
    role: Role


class Invite(Message):
    token: str
    expires_at: datetime


@router.post("/invites", status_code=201)
async def invite(body: InviteRequest, admin: Admin, services: ServicesDep) -> Invite:
    token, expires_at = await create_invite(services, body.role, admin.id)
    return Invite(token=token, expires_at=expires_at)


class UserSummary(Message):
    id: UUID
    username: str
    role: Role
    state: str
    created_at: datetime


@router.get("/users")
async def list_users(_: Admin, services: ServicesDep) -> list[UserSummary]:
    async with services.engine.connect() as connection:
        rows = await connection.execute(
            text("SELECT id, username, role, state, created_at FROM users ORDER BY username")
        )
        return [UserSummary(**row) for row in rows.mappings()]


@router.post("/users/{user_id}/disable", status_code=204)
async def disable_user(user_id: UUID, admin: Admin, services: ServicesDep) -> None:
    # This also makes sure that at least one admin stays active.
    if user_id == admin.id:
        raise ApiError(409, "cannot_disable_yourself")
    async with services.engine.begin() as connection:
        disabled = await connection.scalar(
            text("""
                UPDATE users SET state = 'disabled'
                WHERE id = :id AND state <> 'disabled' RETURNING id
            """),
            {"id": user_id},
        )
        if disabled is None:
            raise ApiError(404, "not_found")
        await connection.execute(text("DELETE FROM sessions WHERE user_id = :id"), {"id": user_id})
        await audit(connection, "user.disabled", actor=admin.id, target=user_id)


class AuditEntry(Message):
    id: int
    occurred_at: datetime
    actor_id: UUID | None
    action: str
    target_id: UUID | None
    details: dict[str, str | int]


@router.get("/audit")
async def read_audit_log(
    _: Admin, services: ServicesDep, before: Annotated[int | None, Query(ge=1)] = None
) -> list[AuditEntry]:
    """The newest entries first. Pass the last ID as `before` to get the next page."""
    async with services.engine.connect() as connection:
        rows = await connection.execute(
            text("""
                SELECT id, occurred_at, actor_id, action, target_id, details FROM audit_log
                WHERE CAST(:before AS bigint) IS NULL OR id < :before
                ORDER BY id DESC LIMIT :limit
            """),
            {"before": before, "limit": AUDIT_PAGE},
        )
        return [AuditEntry(**row) for row in rows.mappings()]
