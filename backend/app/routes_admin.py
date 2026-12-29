from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Query
from pydantic import Field
from sqlalchemy import text

from app.access import Admin, Role, ServicesDep
from app.app_settings import read_settings
from app.audit import audit
from app.cleanup import close_uploads_without_session, purge_files
from app.errors import ApiError
from app.invites import create_invite
from app.messages import Message, PasswordProof
from app.registration import check_password

router = APIRouter(prefix="/api")

AUDIT_PAGE = 100
MAX_LIMIT_BYTES = 1024**5

Bytes = Annotated[int, Field(ge=0, le=MAX_LIMIT_BYTES, strict=True)]


class Overview(Message):
    active_users: int
    waiting_users: int
    disabled_users: int
    files: int
    used_bytes: int
    total_limit_bytes: int
    open_sign_up: bool
    # Entries of the audit log in the last 24 hours.
    logins: int
    failed_logins: int
    uploads: int
    downloads: int
    open_warnings: int


@router.get("/overview")
async def read_overview(_: Admin, services: ServicesDep) -> Overview:
    async with services.engine.connect() as connection:
        row = (
            await connection.execute(
                text("""
                    SELECT u.*, f.*, a.*, s.open_sign_up,
                        (SELECT count(*) FROM activity_warnings WHERE state = 'open')
                            AS open_warnings,
                        s.total_storage_limit AS total_limit_bytes
                    FROM app_settings s,
                        (SELECT count(*) FILTER (WHERE state = 'active') AS active_users,
                            count(*) FILTER (WHERE state = 'pending') AS waiting_users,
                            count(*) FILTER (WHERE state = 'disabled') AS disabled_users
                         FROM users) u,
                        (SELECT count(*) FILTER (WHERE state = 'ready') AS files,
                            coalesce(sum(stored_size), 0)::bigint AS used_bytes
                         FROM files) f,
                        (SELECT count(*) FILTER (WHERE action = 'login.succeeded') AS logins,
                            count(*) FILTER (WHERE action = 'login.failed') AS failed_logins,
                            count(*) FILTER (WHERE action = 'file.uploaded') AS uploads,
                            count(*) FILTER (WHERE action = 'file.download_started') AS downloads
                         FROM audit_log WHERE occurred_at > now() - interval '24 hours') a
                """)
            )
        ).one()
    return Overview(**row._mapping)


class NewInvite(Message):
    token: str
    expires_at: datetime


@router.post("/invites", status_code=201)
async def invite(admin: Admin, services: ServicesDep) -> NewInvite:
    token, expires_at = await create_invite(services, "user", admin.id)
    return NewInvite(token=token, expires_at=expires_at)


@router.post("/invites/admin", status_code=201)
async def invite_admin(body: PasswordProof, admin: Admin, services: ServicesDep) -> NewInvite:
    # An open page of an admin is not enough to make another admin.
    await check_password(services, admin, body.login_id, body.login_finish)
    lifetime = services.settings.admin_invite_lifetime
    token, expires_at = await create_invite(services, "admin", admin.id, lifetime)
    return NewInvite(token=token, expires_at=expires_at)


class InviteSummary(Message):
    id: UUID
    role: Role
    created_at: datetime
    expires_at: datetime
    used_by: str | None
    used: bool


@router.get("/invites")
async def list_invites(_: Admin, services: ServicesDep) -> list[InviteSummary]:
    async with services.engine.connect() as connection:
        rows = await connection.execute(
            text("""
                SELECT i.user_id AS id, i.role, i.created_at, i.expires_at,
                    u.username AS used_by, i.used_at IS NOT NULL AS used
                FROM invites i LEFT JOIN users u ON u.id = i.user_id
                WHERE i.expires_at > now() ORDER BY i.created_at DESC, i.user_id
            """)
        )
        return [InviteSummary(**row) for row in rows.mappings()]


@router.delete("/invites/{invite_id}", status_code=204)
async def remove_invite(invite_id: UUID, admin: Admin, services: ServicesDep) -> None:
    async with services.engine.begin() as connection:
        removed = await connection.scalar(
            text("DELETE FROM invites WHERE user_id = :id AND used_at IS NULL RETURNING 1"),
            {"id": invite_id},
        )
        if not removed:
            raise ApiError(404, "not_found")
        await audit(connection, "invite.removed", actor=admin.id, target=invite_id)


class UserSummary(Message):
    id: UUID
    username: str
    # Empty for an account from before these details existed.
    first_name: str | None
    last_name: str | None
    email: str | None
    phone: str | None
    role: Role
    state: str
    created_at: datetime
    used_bytes: int
    # Empty if the user has the normal limit from the settings.
    own_limit_bytes: int | None


@router.get("/users")
async def list_users(_: Admin, services: ServicesDep) -> list[UserSummary]:
    async with services.engine.connect() as connection:
        rows = await connection.execute(
            text("""
                SELECT u.id, u.username, u.role, u.state, u.created_at,
                    d.first_name, d.last_name, e.name AS email, p.name AS phone,
                    u.storage_limit AS own_limit_bytes,
                    (SELECT coalesce(sum(f.stored_size), 0)::bigint FROM files f
                     WHERE f.owner_id = u.id AND f.state <> 'deleting') AS used_bytes
                FROM users u
                    LEFT JOIN user_details d ON d.user_id = u.id
                    LEFT JOIN login_names e ON e.user_id = u.id AND e.kind = 'email'
                    LEFT JOIN login_names p ON p.user_id = u.id AND p.kind = 'phone'
                ORDER BY u.username
            """)
        )
        return [UserSummary(**row) for row in rows.mappings()]


@router.post("/users/{user_id}/disable", status_code=204)
async def disable_user(user_id: UUID, admin: Admin, services: ServicesDep) -> None:
    if user_id == admin.id:
        raise ApiError(409, "cannot_disable_yourself")
    async with services.engine.begin() as connection:
        # Two admins could disable each other at the same moment. The lock lets the first one
        # finish, and the second is then no longer active. So one admin always stays active.
        admins = await connection.scalars(
            text("""
                SELECT id FROM users WHERE role = 'admin' AND state = 'active'
                ORDER BY id FOR UPDATE
            """)
        )
        if admin.id not in list(admins):
            raise ApiError(401, "login_required")
        disabled = await connection.scalar(
            text("""
                UPDATE users SET state = 'disabled'
                WHERE id = :id AND state = 'active' RETURNING id
            """),
            {"id": user_id},
        )
        if disabled is None:
            raise ApiError(404, "not_found")
        await connection.execute(text("DELETE FROM sessions WHERE user_id = :id"), {"id": user_id})
        uploads = await close_uploads_without_session(connection, user_id)
        await audit(connection, "user.disabled", actor=admin.id, target=user_id)
    await purge_files(services, uploads)


@router.post("/users/{user_id}/enable", status_code=204)
async def enable_user(user_id: UUID, admin: Admin, services: ServicesDep) -> None:
    async with services.engine.begin() as connection:
        enabled = await connection.scalar(
            text("""
                UPDATE users SET state = 'active'
                WHERE id = :id AND state = 'disabled' RETURNING id
            """),
            {"id": user_id},
        )
        if enabled is None:
            raise ApiError(404, "not_found")
        await audit(connection, "user.enabled", actor=admin.id, target=user_id)


class SpaceLimit(Message):
    limit_bytes: Bytes | None


@router.put("/users/{user_id}/space-limit", status_code=204)
async def set_space_limit(
    user_id: UUID, body: SpaceLimit, admin: Admin, services: ServicesDep
) -> None:
    """Without a number, the user gets the normal limit from the settings again."""
    async with services.engine.begin() as connection:
        changed = await connection.scalar(
            text("""
                UPDATE users SET storage_limit = :limit
                WHERE id = :id AND role = 'user' RETURNING id
            """),
            {"id": user_id, "limit": body.limit_bytes},
        )
        if changed is None:
            raise ApiError(404, "not_found")
        details: dict[str, str | int] = (
            {"limit": "normal"} if body.limit_bytes is None else {"size": body.limit_bytes}
        )
        await audit(
            connection, "user.space_limit_changed", actor=admin.id, target=user_id, details=details
        )


class SettingsBody(Message):
    open_sign_up: Annotated[bool, Field(strict=True)]
    user_limit_bytes: Bytes
    total_limit_bytes: Bytes


@router.get("/settings")
async def show_settings(_: Admin, services: ServicesDep) -> SettingsBody:
    async with services.engine.connect() as connection:
        current = await read_settings(connection)
    return SettingsBody(
        open_sign_up=current.open_sign_up,
        user_limit_bytes=current.user_storage_limit,
        total_limit_bytes=current.total_storage_limit,
    )


@router.put("/settings", status_code=204)
async def change_settings(body: SettingsBody, admin: Admin, services: ServicesDep) -> None:
    async with services.engine.begin() as connection:
        old = await read_settings(connection, lock=True)
        await connection.execute(
            text("""
                UPDATE app_settings SET open_sign_up = :open_sign_up,
                    user_storage_limit = :user_limit_bytes,
                    total_storage_limit = :total_limit_bytes
            """),
            body.model_dump(),
        )
        if old.open_sign_up != body.open_sign_up:
            mode: Literal["open", "invite only"] = "open" if body.open_sign_up else "invite only"
            await audit(
                connection, "settings.sign_up_changed", actor=admin.id, details={"mode": mode}
            )
        for action, before, after in (
            ("settings.user_limit_changed", old.user_storage_limit, body.user_limit_bytes),
            ("settings.total_limit_changed", old.total_storage_limit, body.total_limit_bytes),
        ):
            if before != after:
                await audit(connection, action, actor=admin.id, details={"size": after})


class AuditEntry(Message):
    id: int
    occurred_at: datetime
    actor_id: UUID | None
    actor_username: str | None
    action: str
    target_id: UUID | None
    # Empty if the target is a file or an invite.
    target_username: str | None
    receiver_username: str | None
    details: dict[str, str | int]


@router.get("/audit")
async def read_audit_log(
    _: Admin,
    services: ServicesDep,
    before: Annotated[int | None, Query(ge=1)] = None,
    user: UUID | None = None,
) -> list[AuditEntry]:
    """The newest entries first. Pass the last ID as `before` to get the next page.

    With a user, only what this user did, and what others did to the account.

    The log holds IDs only. The names are looked up now, so only real users have one.
    """
    async with services.engine.connect() as connection:
        rows = await connection.execute(
            text("""
                SELECT l.id, l.occurred_at, l.actor_id, l.action, l.target_id, l.details,
                    a.username AS actor_username, t.username AS target_username,
                    r.username AS receiver_username
                FROM audit_log l
                LEFT JOIN users a ON a.id = l.actor_id
                LEFT JOIN users t ON t.id = l.target_id
                LEFT JOIN users r ON r.id::text = l.details->>'receiver'
                WHERE (CAST(:before AS bigint) IS NULL OR l.id < :before)
                    AND (CAST(:user AS uuid) IS NULL OR :user IN (l.actor_id, l.target_id))
                ORDER BY l.id DESC LIMIT :limit
            """),
            {"before": before, "user": user, "limit": AUDIT_PAGE},
        )
        return [AuditEntry(**row) for row in rows.mappings()]
