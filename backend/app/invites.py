import secrets
from datetime import datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import text

from app.access import Role, hash_token
from app.audit import audit
from app.services import Services


async def create_invite(
    services: Services, role: Role, actor: UUID | None, lifetime: timedelta | None = None
) -> tuple[str, datetime]:
    token = secrets.token_urlsafe(32)
    user_id = uuid4()
    async with services.engine.begin() as connection:
        expires_at = await connection.scalar(
            text("""
                INSERT INTO invites (token_hash, user_id, role, expires_at)
                VALUES (:token, :user_id, :role, now() + :lifetime)
                RETURNING expires_at
            """),
            {
                "token": hash_token(token),
                "user_id": user_id,
                "role": role,
                "lifetime": lifetime or services.settings.invite_lifetime,
            },
        )
        details: dict[str, str | int] = {"role": role}
        await audit(connection, "invite.created", actor=actor, target=user_id, details=details)
    assert isinstance(expires_at, datetime)  # noqa: S101
    return token, expires_at
