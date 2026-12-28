import json
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection


async def audit(
    connection: AsyncConnection,
    action: str,
    *,
    actor: UUID | None = None,
    target: UUID | None = None,
    details: dict[str, str | int] | None = None,
) -> None:
    """Add an entry in the caller's transaction. Never pass typed names, keys or tokens."""
    await connection.execute(
        text("""
            INSERT INTO audit_log (actor_id, action, target_id, details)
            VALUES (:actor, :action, :target, CAST(:details AS jsonb))
        """),
        {"actor": actor, "action": action, "target": target, "details": json.dumps(details or {})},
    )
