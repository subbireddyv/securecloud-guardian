import asyncio
import hashlib
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import text

from app.audit import audit
from app.pieces import NotEnoughPiecesError, rebuild_chunk, split_chunk
from app.services import Services
from app.storage import piece_hashes


@dataclass
class RepairReport:
    chunks: int = 0
    repaired: int = 0
    unreachable: int = 0
    lost_chunks: int = 0


async def _set_stored(
    services: Services, file_id: UUID, number: int, node: int, stored: bool
) -> None:
    async with services.engine.begin() as connection:
        await connection.execute(
            text("""
                UPDATE pieces SET stored = :stored
                WHERE file_id = :file_id AND number = :number AND node = :node
                    AND stored <> :stored
            """),
            {"file_id": file_id, "number": number, "node": node, "stored": stored},
        )


async def _repair_chunk(
    services: Services, file_id: UUID, number: int, report: RepairReport
) -> None:
    hashes = await piece_hashes(services, file_id, number)
    found = await asyncio.gather(
        *(services.nodes.read(node, file_id, number) for node in range(len(hashes)))
    )
    good = {
        node: data
        for node, data in enumerate(found)
        if data is not None and hashlib.sha256(data).digest() == hashes[node]
    }
    report.chunks += 1
    bad = [node for node in range(len(hashes)) if node not in good]
    pieces = []
    if bad:
        try:
            pieces = split_chunk(rebuild_chunk(good, hashes))
        except NotEnoughPiecesError:
            report.lost_chunks += 1
            return
        if [piece.sha256 for piece in pieces] != hashes:
            raise RuntimeError("The rebuilt pieces do not match their saved hashes")
    for node in range(len(hashes)):
        is_stored = node in good
        if not is_stored:
            is_stored = await services.nodes.save(node, file_id, number, pieces[node].data)
            report.repaired += is_stored
            report.unreachable += not is_stored
        await _set_stored(services, file_id, number, node, is_stored)


async def _is_ready(services: Services, file_id: UUID) -> bool:
    async with services.engine.connect() as connection:
        state = await connection.scalar(
            text("SELECT state FROM files WHERE id = :id"), {"id": file_id}
        )
    return bool(state == "ready")


async def repair(services: Services) -> RepairReport:
    report = RepairReport()
    async with services.engine.connect() as connection:
        files = (
            await connection.execute(text("SELECT id, chunks FROM files WHERE state = 'ready'"))
        ).all()
    for file_id, chunks in files:
        for number in range(chunks):
            if not await _is_ready(services, file_id):
                break
            await _repair_chunk(services, file_id, number, report)
        if not await _is_ready(services, file_id):
            # The owner deleted the file meanwhile. Remove what was just saved again.
            await services.nodes.delete_file(file_id)
    async with services.engine.begin() as connection:
        details: dict[str, str | int] = {
            "repaired": report.repaired,
            "unreachable": report.unreachable,
            "lost_chunks": report.lost_chunks,
        }
        await audit(connection, "storage.repaired", details=details)
    return report
