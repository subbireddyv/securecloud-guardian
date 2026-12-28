import asyncio
import logging
import time
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from app.audit import audit
from app.services import Services

logger = logging.getLogger(__name__)

# After this time, going on with a download is written to the audit log as a new one.
DOWNLOAD_SECONDS = 600


async def purge_file(services: Services, file_id: UUID) -> bool:
    """Delete the pieces of a file in state 'deleting', then its row. Safe to repeat."""
    if services.active_writes[file_id] or not await services.nodes.delete_file(file_id):
        return False
    async with services.engine.begin() as connection:
        await connection.execute(
            text("DELETE FROM files WHERE id = :id AND state = 'deleting'"), {"id": file_id}
        )
    return True


async def close_uploads_without_session(
    connection: AsyncConnection, owner: UUID | None = None
) -> list[UUID]:
    """The file key is only in the page that started the upload, so no later login can go on.

    Without an owner, this looks at the uploads of everybody. Purge the returned files.
    """
    return list(
        await connection.scalars(
            text("""
                UPDATE files f SET state = 'deleting'
                WHERE f.state = 'uploading'
                    AND (CAST(:owner AS uuid) IS NULL OR f.owner_id = :owner)
                    AND NOT EXISTS (
                        SELECT 1 FROM sessions s
                        WHERE s.user_id = f.owner_id AND s.expires_at > now()
                    )
                RETURNING f.id
            """),
            {"owner": owner},
        )
    )


async def purge_files(services: Services, file_ids: list[UUID]) -> None:
    for file_id in file_ids:
        await purge_file(services, file_id)


async def clean_up(services: Services) -> None:
    async with services.engine.begin() as connection:
        await connection.execute(
            text("""
                UPDATE files f SET state = 'deleting' FROM uploads u
                WHERE u.file_id = f.id AND f.state = 'uploading' AND u.expires_at <= now()
            """)
        )
        await connection.execute(text("DELETE FROM sessions WHERE expires_at <= now()"))
        await close_uploads_without_session(connection)
        await connection.execute(text("DELETE FROM invites WHERE expires_at <= now()"))
        await connection.execute(
            text("DELETE FROM users WHERE state = 'pending' AND created_at <= now() - :lifetime"),
            {"lifetime": services.settings.pending_account_lifetime},
        )
        # A browser that sees a wrong password can stop here. Without this, nobody would know.
        for attempt in services.logins.take_unused():
            await audit(connection, "login.failed", target=attempt.user_id)
    old = time.monotonic() - DOWNLOAD_SECONDS
    for key in [key for key, started in services.recent_downloads.items() if started < old]:
        del services.recent_downloads[key]

    async with services.engine.connect() as connection:
        waiting = list(
            await connection.scalars(text("SELECT id FROM files WHERE state = 'deleting'"))
        )
    await purge_files(services, waiting)


async def clean_up_forever(services: Services) -> None:
    while True:
        try:
            await clean_up(services)
        except Exception as error:
            # The next round tries again. Only the type is logged, never the details.
            logger.warning("Cleanup failed: error=%s", type(error).__name__)
        await asyncio.sleep(services.settings.cleanup_interval_seconds)
