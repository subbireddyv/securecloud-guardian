import asyncio
import logging
from uuid import UUID

from sqlalchemy import text

from app.services import Services

logger = logging.getLogger(__name__)


async def purge_file(services: Services, file_id: UUID) -> bool:
    """Delete the pieces of a file in state 'deleting', then its row. Safe to repeat."""
    if services.active_writes[file_id] or not await services.nodes.delete_file(file_id):
        return False
    async with services.engine.begin() as connection:
        await connection.execute(
            text("DELETE FROM files WHERE id = :id AND state = 'deleting'"), {"id": file_id}
        )
    return True


async def clean_up(services: Services) -> None:
    async with services.engine.begin() as connection:
        await connection.execute(
            text("""
                UPDATE files f SET state = 'deleting' FROM uploads u
                WHERE u.file_id = f.id AND f.state = 'uploading' AND u.expires_at <= now()
            """)
        )
        await connection.execute(text("DELETE FROM sessions WHERE expires_at <= now()"))
        await connection.execute(text("DELETE FROM invites WHERE expires_at <= now()"))
        await connection.execute(
            text("DELETE FROM users WHERE state = 'pending' AND created_at <= now() - :lifetime"),
            {"lifetime": services.settings.pending_account_lifetime},
        )
    async with services.engine.connect() as connection:
        waiting = list(
            await connection.scalars(text("SELECT id FROM files WHERE state = 'deleting'"))
        )
    for file_id in waiting:
        await purge_file(services, file_id)


async def clean_up_forever(services: Services) -> None:
    while True:
        try:
            await clean_up(services)
        except Exception as error:
            # The next round tries again. Only the type is logged, never the details.
            logger.warning("Cleanup failed: error=%s", type(error).__name__)
        await asyncio.sleep(services.settings.cleanup_interval_seconds)
