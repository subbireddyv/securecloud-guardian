from typing import Any

from sqlalchemy import Row, text

from app.errors import ApiError
from app.opaque import OpaqueRefusedError
from app.services import Services


async def find_active_user(services: Services, username: str) -> Row[Any] | None:
    async with services.engine.connect() as connection:
        return (
            await connection.execute(
                text("SELECT * FROM users WHERE username = :username AND state = 'active'"),
                {"username": username},
            )
        ).one_or_none()


async def registration_response(services: Services, username: str, request: str) -> str:
    """The server's part of setting a password. It never sees the password itself."""
    try:
        return await services.opaque.register(username, request)
    except OpaqueRefusedError:
        raise ApiError(400, "bad_request") from None
