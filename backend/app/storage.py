"""Moves chunks between requests, the storage nodes and the database."""

import asyncio
import hashlib
import hmac
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from uuid import UUID

from sqlalchemy import text

from app.errors import ApiError
from app.pieces import PIECES_NEEDED, NotEnoughPiecesError, Piece, rebuild_chunk, split_chunk
from app.services import Services

logger = logging.getLogger(__name__)

NODES_NEEDED_TO_SAVE = 4


@asynccontextmanager
async def _writing(services: Services, file_id: UUID, number: int) -> AsyncIterator[None]:
    """One writer per chunk, and no cleanup of the file while a chunk is being written."""
    key = (file_id, number)
    lock = services.chunk_locks.setdefault(key, asyncio.Lock())
    services.active_writes[file_id] += 1
    try:
        async with lock:
            yield
    finally:
        services.active_writes[file_id] -= 1
        if services.active_writes[file_id] == 0:
            del services.active_writes[file_id]
            for other in [k for k in services.chunk_locks if k[0] == file_id]:
                del services.chunk_locks[other]


async def _saved_chunk_hash(services: Services, file_id: UUID, number: int) -> bytes | None:
    """Fails if the upload was closed or removed while this chunk was waiting."""
    async with services.engine.connect() as connection:
        row = (
            await connection.execute(
                text("""
                    SELECT c.sha256 FROM files f
                    LEFT JOIN chunks c ON c.file_id = f.id AND c.number = :number
                    WHERE f.id = :file_id AND f.state = 'uploading'
                """),
                {"file_id": file_id, "number": number},
            )
        ).one_or_none()
    if row is None:
        raise ApiError(404, "not_found")
    saved: bytes | None = row.sha256
    return saved


async def _record_chunk(
    services: Services,
    file_id: UUID,
    number: int,
    sha256: bytes,
    pieces: list[Piece],
    stored: list[bool],
) -> bool:
    async with services.engine.begin() as connection:
        # The lock on the row makes cleanup and finishing wait until the chunk is recorded.
        still_open = await connection.scalar(
            text("""
                SELECT 1 FROM files f JOIN uploads u ON u.file_id = f.id
                WHERE f.id = :file_id AND f.state = 'uploading' AND u.expires_at > now()
                FOR SHARE OF f
            """),
            {"file_id": file_id},
        )
        if not still_open:
            return False
        await connection.execute(
            text("INSERT INTO chunks (file_id, number, sha256) VALUES (:file_id, :number, :hash)"),
            {"file_id": file_id, "number": number, "hash": sha256},
        )
        await connection.execute(
            text("""
                INSERT INTO pieces (file_id, number, node, sha256, stored)
                VALUES (:file_id, :number, :node, :sha256, :stored)
            """),
            [
                {
                    "file_id": file_id,
                    "number": number,
                    "node": node,
                    "sha256": piece.sha256,
                    "stored": stored[node],
                }
                for node, piece in enumerate(pieces)
            ],
        )
    return True


async def _nodes_with_chunk(services: Services, file_id: UUID, number: int) -> list[int]:
    async with services.engine.connect() as connection:
        rows = await connection.scalars(
            text("""
                SELECT node FROM pieces
                WHERE file_id = :file_id AND number = :number AND stored ORDER BY node
            """),
            {"file_id": file_id, "number": number},
        )
        return list(rows)


async def save_chunk(services: Services, file_id: UUID, number: int, chunk: bytes) -> list[int]:
    """Returns the nodes that have stored their piece."""
    async with _writing(services, file_id, number):
        sha256 = await asyncio.to_thread(lambda: hashlib.sha256(chunk).digest())
        saved = await _saved_chunk_hash(services, file_id, number)
        if saved is not None:
            if hmac.compare_digest(saved, sha256):
                return await _nodes_with_chunk(services, file_id, number)
            raise ApiError(409, "chunk_already_saved")

        pieces = await asyncio.to_thread(split_chunk, chunk)
        stored = await services.nodes.save_all(file_id, number, [piece.data for piece in pieces])
        if sum(stored) < NODES_NEEDED_TO_SAVE:
            raise ApiError(503, "not_enough_nodes")
        if not await _record_chunk(services, file_id, number, sha256, pieces, stored):
            # The upload expired meanwhile. Its file is cleaned up when this writer is done.
            raise ApiError(404, "not_found")
        return [node for node, is_stored in enumerate(stored) if is_stored]


async def piece_hashes(services: Services, file_id: UUID, number: int) -> list[bytes]:
    async with services.engine.connect() as connection:
        rows = await connection.scalars(
            text("""
                SELECT sha256 FROM pieces
                WHERE file_id = :file_id AND number = :number ORDER BY node
            """),
            {"file_id": file_id, "number": number},
        )
        return list(rows)


async def load_chunk(services: Services, file_id: UUID, number: int) -> bytes:
    """Ask all nodes at once and stop after three good pieces, so a slow node costs nothing."""
    hashes = await piece_hashes(services, file_id, number)
    good: dict[int, bytes] = {}

    async def fetch(node: int) -> None:
        data = await services.nodes.read(node, file_id, number)
        if data is None:
            return
        actual = await asyncio.to_thread(lambda: hashlib.sha256(data).digest())
        if hmac.compare_digest(actual, hashes[node]):
            good[node] = data
        else:
            logger.warning("Bad piece ignored: node=%s file=%s chunk=%s", node + 1, file_id, number)

    tasks = [asyncio.create_task(fetch(node)) for node in range(len(hashes))]
    try:
        for finished in asyncio.as_completed(tasks):
            await finished
            if len(good) >= PIECES_NEEDED:
                break
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
    try:
        return await asyncio.to_thread(rebuild_chunk, good, hashes)
    except NotEnoughPiecesError:
        raise ApiError(503, "not_enough_nodes") from None
