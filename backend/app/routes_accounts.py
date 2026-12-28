"""Login, logout, and what belongs to the logged-in user."""

import secrets
from datetime import datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from pydantic import Field
from sqlalchemy import text

from app.access import (
    SESSION_COOKIE,
    CurrentUser,
    FileUser,
    Role,
    ServicesDep,
    hash_token,
    limited,
)
from app.audit import audit
from app.cleanup import close_uploads_without_session, purge_files
from app.errors import ApiError
from app.messages import (
    EncryptedRecord,
    KnownKeysRecord,
    Message,
    OpaqueText,
    Share,
    Token,
    Username,
)
from app.opaque import OpaqueRefusedError
from app.registration import find_active_user
from app.services import LoginAttempt
from app.single_use import StoreFullError

router = APIRouter(prefix="/api")

COOKIE_PATH = "/api"


class LoginStart(Message):
    username: Username
    login_request: OpaqueText


class LoginStarted(Message):
    login_id: str
    login_response: str


@router.post("/login/start", dependencies=[Depends(limited("login"))])
async def start_login(body: LoginStart, services: ServicesDep) -> LoginStarted:
    user = await find_active_user(services, body.username)
    record = user.opaque_record if user else None
    try:
        started = await services.opaque.start_login(body.username, record, body.login_request)
    except OpaqueRefusedError:
        raise ApiError(400, "bad_request") from None
    attempt = LoginAttempt(started.state, user.id if user else None, record)
    try:
        login_id = services.logins.add(attempt)
    except StoreFullError:
        raise ApiError(429, "too_many_requests") from None
    return LoginStarted(login_id=login_id, login_response=started.response)


class LoginFinish(Message):
    login_id: Token
    login_finish: OpaqueText


class LoggedIn(Message):
    user_id: UUID
    username: str
    role: Role
    session_seconds: int
    encrypted_private_key: EncryptedRecord
    encrypted_share1: EncryptedRecord
    share2: Share


@router.post("/login/finish")
async def finish_login(body: LoginFinish, services: ServicesDep, response: Response) -> LoggedIn:
    attempt = services.logins.take(body.login_id)
    if attempt is None:
        raise ApiError(401, "login_failed")
    try:
        await services.opaque.finish_login(attempt.state, body.login_finish)
    except OpaqueRefusedError:
        # For an unknown user the entry has no target. The typed name could be a password.
        async with services.engine.begin() as connection:
            await audit(connection, "login.failed", target=attempt.user_id)
        raise ApiError(401, "login_failed") from None

    token = secrets.token_urlsafe(32)
    lifetime = services.settings.session_lifetime
    async with services.engine.begin() as connection:
        # The record is checked again: a recovery or an admin may have been faster.
        user = (
            await connection.execute(
                text("""
                    SELECT * FROM users
                    WHERE id = :id AND state = 'active' AND opaque_record = :record
                    FOR SHARE
                """),
                {"id": attempt.user_id, "record": attempt.record},
            )
        ).one_or_none()
        if user is None:
            raise ApiError(401, "login_failed")
        await connection.execute(
            text("""
                INSERT INTO sessions (token_hash, user_id, expires_at)
                VALUES (:token, :user_id, now() + :lifetime)
            """),
            {"token": hash_token(token), "user_id": user.id, "lifetime": lifetime},
        )
        await audit(connection, "login.succeeded", actor=user.id, target=user.id)
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=int(lifetime.total_seconds()),
        path=COOKIE_PATH,
        httponly=True,
        samesite="strict",
    )
    return LoggedIn(
        user_id=user.id,
        username=user.username,
        role=user.role,
        session_seconds=int(lifetime.total_seconds()),
        encrypted_private_key=user.encrypted_private_key,
        encrypted_share1=user.encrypted_share1,
        share2=user.share2,
    )


@router.post("/logout", status_code=204)
async def log_out(
    request: Request, user: CurrentUser, services: ServicesDep, response: Response
) -> None:
    async with services.engine.begin() as connection:
        await connection.execute(
            text("DELETE FROM sessions WHERE token_hash = :token"),
            {"token": hash_token(request.cookies[SESSION_COOKIE])},
        )
        uploads = await close_uploads_without_session(connection, user.id)
        await audit(connection, "logout", actor=user.id, target=user.id)
    await purge_files(services, uploads)
    response.delete_cookie(SESSION_COOKIE, path=COOKIE_PATH, httponly=True, samesite="strict")


class Account(Message):
    user_id: UUID
    created_at: datetime
    used_bytes: int
    limit_bytes: int


@router.get("/account")
async def read_account(user: CurrentUser, services: ServicesDep) -> Account:
    """The page also calls this every minute, to notice when its session has ended."""
    async with services.engine.connect() as connection:
        row = (
            await connection.execute(
                text("""
                    SELECT u.id AS user_id, u.created_at,
                        coalesce(u.storage_limit, s.user_storage_limit) AS limit_bytes,
                        (SELECT coalesce(sum(f.stored_size), 0) FROM files f
                         WHERE f.owner_id = u.id AND f.state <> 'deleting')::bigint AS used_bytes
                    FROM users u CROSS JOIN app_settings s WHERE u.id = :id
                """),
                {"id": user.id},
            )
        ).one()
    return Account(**row._mapping)


class KnownKeys(Message):
    version: int
    record: KnownKeysRecord | None


@router.get("/known-keys")
async def read_known_keys(user: FileUser, services: ServicesDep) -> KnownKeys:
    async with services.engine.connect() as connection:
        row = (
            await connection.execute(
                text("""
                    SELECT known_keys_version AS version, known_keys AS record
                    FROM users WHERE id = :id
                """),
                {"id": user.id},
            )
        ).one()
    return KnownKeys(**row._mapping)


class KnownKeysUpdate(Message):
    # The version that the browser changed. Another tab may have saved a newer one.
    version: Annotated[int, Field(ge=0, strict=True)]
    record: KnownKeysRecord


@router.put("/known-keys", status_code=204)
async def save_known_keys(body: KnownKeysUpdate, user: FileUser, services: ServicesDep) -> None:
    async with services.engine.begin() as connection:
        saved = await connection.scalar(
            text("""
                UPDATE users SET known_keys = :record, known_keys_version = known_keys_version + 1
                WHERE id = :id AND known_keys_version = :version RETURNING 1
            """),
            {"id": user.id, "version": body.version, "record": body.record},
        )
    if not saved:
        raise ApiError(409, "known_keys_changed")
