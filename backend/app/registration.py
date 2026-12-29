"""The names that a person logs in with, and the login record of each name."""

import asyncio
import hashlib
import hmac
from collections.abc import Mapping
from typing import Any
from uuid import UUID

from sqlalchemy import Row, text
from sqlalchemy.ext.asyncio import AsyncConnection

from app.access import User
from app.audit import audit
from app.errors import ApiError
from app.messages import LoginKind, NewLogins, RegistrationRequests
from app.opaque import OpaqueRefusedError
from app.services import Services

Names = Mapping[LoginKind, str]


async def find_active_user(services: Services, login_name: str) -> Row[Any] | None:
    async with services.engine.connect() as connection:
        return (
            await connection.execute(
                text("""
                    SELECT u.*, l.opaque_record
                    FROM login_names l JOIN users u ON u.id = l.user_id
                    WHERE l.name = :name AND u.state = 'active'
                """),
                {"name": login_name},
            )
        ).one_or_none()


async def read_names(connection: AsyncConnection, user_id: UUID) -> Names:
    rows = await connection.execute(
        text("SELECT kind, name FROM login_names WHERE user_id = :id"), {"id": user_id}
    )
    return {row.kind: row.name for row in rows}


async def registration_responses(
    services: Services, names: Names, requests: RegistrationRequests
) -> dict[LoginKind, str]:
    """The server's part of setting a password. It never sees the password itself."""
    if names.keys() != requests.keys():
        raise ApiError(400, "bad_request")
    try:
        replies = await asyncio.gather(
            *(services.opaque.register(name, requests[kind]) for kind, name in names.items())
        )
    except OpaqueRefusedError:
        raise ApiError(400, "bad_request") from None
    return dict(zip(names, replies, strict=True))


async def replace_logins(
    connection: AsyncConnection, user_id: UUID, names: Names, logins: NewLogins
) -> bool:
    """False if a name was added or changed since the first step. Then nothing may be saved."""
    if await read_names(connection, user_id) != names or logins.keys() != names.keys():
        return False
    for kind, login in logins.items():
        await connection.execute(
            text("""
                UPDATE login_names SET opaque_record = :record, encrypted_share1 = :share1
                WHERE user_id = :id AND kind = :kind
            """),
            {
                "id": user_id,
                "kind": kind,
                "record": login.registration_record,
                "share1": login.encrypted_share1,
            },
        )
    return True


async def add_logins(
    connection: AsyncConnection, user_id: UUID, names: Names, logins: NewLogins
) -> None:
    if logins.keys() != names.keys():
        raise ApiError(400, "bad_request")
    for kind, name in names.items():
        # Without an error in the database, whose log would show the name.
        added = await connection.scalar(
            text("""
                INSERT INTO login_names (name, kind, user_id, opaque_record, encrypted_share1)
                VALUES (:name, :kind, :user_id, :record, :share1)
                ON CONFLICT DO NOTHING RETURNING 1
            """),
            {
                "name": name,
                "kind": kind,
                "user_id": user_id,
                "record": logins[kind].registration_record,
                "share1": logins[kind].encrypted_share1,
            },
        )
        if not added:
            raise ApiError(409, f"{kind}_taken")


def username_hash(services: Services, username: str) -> bytes:
    key = services.settings.read_secret("deleted_name_key").encode()
    return hmac.digest(key, username.encode(), hashlib.sha256)


async def check_names_are_free(
    services: Services, connection: AsyncConnection, names: Names, user_id: UUID | None = None
) -> None:
    for kind, name in names.items():
        taken = await connection.scalar(
            text("SELECT user_id FROM login_names WHERE name = :name"), {"name": name}
        )
        if kind == "username" and not taken:
            taken = await connection.scalar(
                text("SELECT 1 FROM deleted_usernames WHERE name_hash = :hash"),
                {"hash": username_hash(services, name)},
            )
        if taken and taken != user_id:
            raise ApiError(409, f"{kind}_taken")


async def check_password(services: Services, user: User, login_id: str, login_finish: str) -> str:
    """Needs a new login with the password, so an open page is not enough. Returns its record."""
    attempt = services.logins.take(login_id)
    if attempt is None:
        raise ApiError(403, "password_wrong")
    try:
        if attempt.user_id != user.id or attempt.record is None:
            # Counts as a failed login too, or this would be a way to guess without a trace.
            raise OpaqueRefusedError
        await services.opaque.finish_login(attempt.state, login_finish)
    except OpaqueRefusedError:
        async with services.engine.begin() as connection:
            await audit(connection, "login.failed", target=attempt.user_id)
        raise ApiError(403, "password_wrong") from None
    return attempt.record


async def share1_of(connection: AsyncConnection, user: User, record: str) -> bytes:
    share1: bytes | None = await connection.scalar(
        text("""
            SELECT encrypted_share1 FROM login_names
            WHERE user_id = :id AND opaque_record = :record
        """),
        {"id": user.id, "record": record},
    )
    if share1 is None:
        # The password was changed since this login began.
        raise ApiError(403, "password_wrong")
    return share1
