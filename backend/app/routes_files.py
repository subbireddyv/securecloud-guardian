import time
from datetime import datetime
from typing import Annotated, Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Path, Request, Response
from pydantic import Field
from sqlalchemy import Row, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncConnection

from app.access import FileUser, ServicesDep, User, limited
from app.app_settings import read_settings
from app.audit import audit
from app.cleanup import DOWNLOAD_SECONDS, purge_file
from app.config import NODE_NAMES
from app.errors import ApiError
from app.file_format import (
    CHUNK_BYTES,
    DETAILS_BLOCK,
    MAX_DETAILS_BYTES,
    MAX_FILE_BYTES,
    MAX_UPLOAD_BYTES,
    TAG_BYTES,
    chunk_count,
    encrypted_chunk_size,
    encrypted_size,
    file_hash,
)
from app.messages import Binary, Hash, Message, PublicKey, Username, WrappedKey
from app.services import Services
from app.storage import load_chunk, save_chunk

router = APIRouter(prefix="/api")

# Version, nonce and tag around the padded text.
RECORD_BYTES = 1 + 12 + TAG_BYTES
MAX_FOLDER_BYTES = 4096 + RECORD_BYTES

ChunkNumber = Annotated[int, Path(ge=0, lt=MAX_FILE_BYTES // CHUNK_BYTES)]


class UploadRequest(Message):
    size: Annotated[int, Field(ge=0, le=MAX_UPLOAD_BYTES, strict=True)]


class UploadStarted(Message):
    upload_id: UUID
    file_id: UUID


@router.post("/uploads", status_code=201, dependencies=[Depends(limited("upload"))])
async def start_upload(
    body: UploadRequest, sender: FileUser, services: ServicesDep
) -> UploadStarted:
    started = UploadStarted(upload_id=uuid4(), file_id=uuid4())
    stored_size = encrypted_size(body.size)
    async with services.engine.begin() as connection:
        # Waits for a deletion of this account, so no file is left without an owner.
        if not await connection.scalar(
            text("SELECT 1 FROM users WHERE id = :id FOR SHARE"), {"id": sender.id}
        ):
            raise ApiError(401, "login_required")
        # The lock makes uploads start one after the other, so two of them cannot both take
        # the last free space.
        limits = await read_settings(connection, lock=True)
        # Deleted files count for the system until every node has removed its pieces.
        used = (
            await connection.execute(
                text("""
                    SELECT coalesce(sum(f.stored_size), 0) AS total,
                        coalesce(sum(f.stored_size) FILTER (
                            WHERE f.owner_id = :id AND f.state <> 'deleting'), 0) AS own,
                        (SELECT storage_limit FROM users WHERE id = :id) AS own_limit
                    FROM files f
                """),
                {"id": sender.id},
            )
        ).one()
        own_limit = limits.user_storage_limit if used.own_limit is None else used.own_limit
        if used.own + stored_size > own_limit:
            raise ApiError(413, "storage_limit_reached")
        if used.total + stored_size > limits.total_storage_limit:
            raise ApiError(507, "system_full")
        await connection.execute(
            text("""
                INSERT INTO files (id, owner_id, size, stored_size, chunks)
                VALUES (:id, :owner, :size, :stored_size, :chunks)
            """),
            {
                "id": started.file_id,
                "owner": sender.id,
                "size": body.size,
                "stored_size": stored_size,
                "chunks": chunk_count(body.size),
            },
        )
        await connection.execute(
            text("""
                INSERT INTO uploads (id, file_id, expires_at)
                VALUES (:id, :file_id, now() + :lifetime)
            """),
            {
                "id": started.upload_id,
                "file_id": started.file_id,
                "lifetime": services.settings.upload_lifetime,
            },
        )
    return started


async def _open_upload(
    connection: AsyncConnection, upload_id: UUID, sender: User, lock: str = ""
) -> Row[Any]:
    upload = (
        await connection.execute(
            text(f"""
                SELECT f.id AS file_id, f.size, f.chunks, u.finished_at
                FROM uploads u JOIN files f ON f.id = u.file_id
                WHERE u.id = :id AND f.owner_id = :owner AND f.state <> 'deleting'
                    AND (u.finished_at IS NOT NULL OR u.expires_at > now())
                {lock}
            """),  # noqa: S608 - lock is one of two fixed texts below
            {"id": upload_id, "owner": sender.id},
        )
    ).one_or_none()
    if upload is None:
        raise ApiError(404, "not_found")
    if upload.finished_at is not None:
        raise ApiError(409, "upload_finished")
    return upload


async def _read_exactly(request: Request, size: int) -> bytes:
    if request.headers.get("Content-Length") != str(size):
        raise ApiError(400, "wrong_chunk_size")
    body = bytearray()
    async for part in request.stream():
        body += part
        if len(body) > size:
            break
    if len(body) != size:
        raise ApiError(400, "wrong_chunk_size")
    return bytes(body)


class ChunkSaved(Message):
    stored_on: list[str]


@router.put("/uploads/{upload_id}/chunks/{number}")
async def upload_chunk(
    upload_id: UUID, number: ChunkNumber, request: Request, sender: FileUser, services: ServicesDep
) -> ChunkSaved:
    async with services.engine.connect() as connection:
        upload = await _open_upload(connection, upload_id, sender)
    if number >= upload.chunks:
        raise ApiError(400, "wrong_chunk_number")
    # The body is read only after a slot is free. Until then nginx holds it.
    async with services.chunk_slots:
        chunk = await _read_exactly(request, encrypted_chunk_size(upload.size, number))
        nodes = await save_chunk(services, upload.file_id, number, chunk)
    return ChunkSaved(stored_on=[NODE_NAMES[node] for node in nodes])


class UploadFinish(Message):
    encrypted_details: Annotated[Binary, Field(max_length=MAX_DETAILS_BYTES)]
    file_hash: Hash
    wrapped_key: WrappedKey
    # The folder of the file, encrypted for its owner. The server knows only that there is one.
    encrypted_folder: Annotated[Binary, Field(max_length=MAX_FOLDER_BYTES)] | None = None


@router.post("/uploads/{upload_id}/finish", status_code=204)
async def finish_upload(
    upload_id: UUID, body: UploadFinish, sender: FileUser, services: ServicesDep
) -> None:
    padded = len(body.encrypted_details) - TAG_BYTES
    if padded <= 0 or padded % DETAILS_BLOCK:
        raise ApiError(400, "wrong_details_size")
    if body.encrypted_folder is not None:
        padded = len(body.encrypted_folder) - RECORD_BYTES
        if padded <= 0 or padded % DETAILS_BLOCK:
            raise ApiError(400, "wrong_folder_size")
    async with services.engine.begin() as connection:
        upload = await _open_upload(connection, upload_id, sender, "FOR UPDATE OF f")
        if await connection.scalar(
            text("SELECT finished_at FROM uploads WHERE id = :id"), {"id": upload_id}
        ):
            # Another request finished it while this one waited for the lock.
            raise ApiError(409, "upload_finished")
        hashes = list(
            await connection.scalars(
                text("SELECT sha256 FROM chunks WHERE file_id = :id ORDER BY number"),
                {"id": upload.file_id},
            )
        )
        if len(hashes) != upload.chunks:
            raise ApiError(409, "chunks_missing")
        if file_hash(upload.file_id, body.encrypted_details, hashes) != body.file_hash:
            raise ApiError(422, "wrong_file_hash")
        await connection.execute(
            text("""
                UPDATE files SET state = 'ready', encrypted_details = :details, file_hash = :hash,
                    encrypted_folder = :folder
                WHERE id = :id
            """),
            {
                "id": upload.file_id,
                "details": body.encrypted_details,
                "hash": body.file_hash,
                "folder": body.encrypted_folder,
            },
        )
        await connection.execute(
            text("UPDATE uploads SET finished_at = now() WHERE id = :id"), {"id": upload_id}
        )
        await _save_key(connection, upload.file_id, sender.id, sender.id, body.wrapped_key)
        await _audit_file(connection, "file.uploaded", sender, upload.file_id)


@router.delete("/uploads/{upload_id}", status_code=204)
async def cancel_upload(upload_id: UUID, sender: FileUser, services: ServicesDep) -> None:
    async with services.engine.begin() as connection:
        upload = await _open_upload(connection, upload_id, sender, "FOR UPDATE OF f")
        cancelled = await connection.scalar(
            text("""
                UPDATE files SET state = 'deleting'
                WHERE id = :id AND state = 'uploading' RETURNING id
            """),
            {"id": upload.file_id},
        )
        if cancelled is None:
            # Another request finished it while this one waited for the lock.
            raise ApiError(409, "upload_finished")
        await _audit_file(connection, "upload.cancelled", sender, upload.file_id)
    await purge_file(services, upload.file_id)


async def _audit_file(
    connection: AsyncConnection,
    action: str,
    actor: User,
    file_id: UUID,
    receiver: UUID | None = None,
) -> None:
    """The size is the readable size of the file. Its name is unknown to the server."""
    size = await connection.scalar(text("SELECT size FROM files WHERE id = :id"), {"id": file_id})
    details: dict[str, str | int] = {"size": size or 0}
    if receiver:
        details["receiver"] = str(receiver)
    await audit(connection, action, actor=actor.id, target=file_id, details=details)


async def _save_key(
    connection: AsyncConnection, file_id: UUID, sender: UUID, receiver: UUID, wrapped_key: bytes
) -> None:
    await connection.execute(
        text("""
            INSERT INTO file_keys (file_id, sender_id, receiver_id, wrapped_key)
            VALUES (:file_id, :sender, :receiver, :key)
        """),
        {"file_id": file_id, "sender": sender, "receiver": receiver, "key": wrapped_key},
    )


class FileEntry(Message):
    id: UUID
    size: int
    chunks: int
    created_at: datetime
    encrypted_details: Binary
    file_hash: Hash
    wrapped_key: WrappedKey
    sender_id: UUID
    sender_username: str
    sender_public_key: PublicKey
    # The nodes without their piece, once for each different case among the chunks.
    missing_pieces: list[list[str]]
    # The other people with access. Only the owner sees them.
    shared_with: list[str]
    # Only the owner gets this.
    encrypted_folder: Binary | None


@router.get("/files")
async def list_files(user: FileUser, services: ServicesDep) -> list[FileEntry]:
    async with services.engine.connect() as connection:
        rows = await connection.execute(
            text("""
                SELECT f.id, f.size, f.chunks, f.created_at, f.encrypted_details, f.file_hash,
                    k.wrapped_key, k.sender_id, u.username AS sender_username,
                    u.public_key AS sender_public_key,
                    ARRAY(
                        SELECT DISTINCT string_agg(p.node::text, ',' ORDER BY p.node)
                        FROM pieces p WHERE p.file_id = f.id AND NOT p.stored GROUP BY p.number
                    ) AS gaps,
                    ARRAY(
                        SELECT r.username FROM file_keys other
                        JOIN users r ON r.id = other.receiver_id
                        WHERE other.file_id = f.id AND f.owner_id = :user AND r.id <> :user
                        ORDER BY r.username
                    ) AS shared_with,
                    CASE WHEN f.owner_id = :user THEN f.encrypted_folder END AS encrypted_folder
                FROM file_keys k
                JOIN files f ON f.id = k.file_id
                JOIN users u ON u.id = k.sender_id
                WHERE k.receiver_id = :user AND f.state = 'ready'
                ORDER BY f.created_at DESC, f.id
            """),
            {"user": user.id},
        )
        entries = []
        for row in rows.mappings():
            values = dict(row)
            missing = [[NODE_NAMES[int(n)] for n in gap.split(",")] for gap in values.pop("gaps")]
            entries.append(FileEntry(**values, missing_pieces=missing))
        return entries


def _is_new_download(services: Services, user_id: UUID, file_id: UUID, number: int) -> bool:
    """Also true for a later chunk, so nobody avoids the log by leaving out the first one."""
    now = time.monotonic()
    last = services.recent_downloads.get((user_id, file_id))
    if number and last is not None and now - last < DOWNLOAD_SECONDS:
        return False
    services.recent_downloads[(user_id, file_id)] = now
    return True


@router.get("/files/{file_id}/chunks/{number}")
async def download_chunk(
    file_id: UUID, number: ChunkNumber, user: FileUser, services: ServicesDep
) -> Response:
    async with services.engine.begin() as connection:
        chunks = await connection.scalar(
            text("""
                SELECT f.chunks FROM file_keys k JOIN files f ON f.id = k.file_id
                WHERE f.id = :file_id AND k.receiver_id = :user AND f.state = 'ready'
            """),
            {"file_id": file_id, "user": user.id},
        )
        if chunks is None or number >= chunks:
            raise ApiError(404, "not_found")
        if _is_new_download(services, user.id, file_id, number):
            await _audit_file(connection, "file.download_started", user, file_id)
    async with services.chunk_slots:
        chunk = await load_chunk(services, file_id, number)
    return Response(
        chunk, media_type="application/octet-stream", headers={"Cache-Control": "no-store"}
    )


@router.delete("/files/{file_id}", status_code=204)
async def delete_file(file_id: UUID, sender: FileUser, services: ServicesDep) -> None:
    async with services.engine.begin() as connection:
        deleted = await connection.scalar(
            text("""
                UPDATE files SET state = 'deleting'
                WHERE id = :id AND owner_id = :owner AND state = 'ready' RETURNING id
            """),
            {"id": file_id, "owner": sender.id},
        )
        if deleted is None:
            raise ApiError(404, "not_found")
        await connection.execute(text("DELETE FROM file_keys WHERE file_id = :id"), {"id": file_id})
        await _audit_file(connection, "file.deleted", sender, file_id)
    # If a node is down, the cleanup task tries again.
    await purge_file(services, file_id)


class Receiver(Message):
    user_id: UUID
    username: str
    public_key: PublicKey


@router.get("/receivers/{username}", dependencies=[Depends(limited("lookup"))])
async def find_receiver(username: Username, _: FileUser, services: ServicesDep) -> Receiver:
    async with services.engine.connect() as connection:
        row = (
            await connection.execute(
                text("""
                    SELECT id AS user_id, username, public_key FROM users
                    WHERE username = :username AND state = 'active' AND role = 'user'
                """),
                {"username": username},
            )
        ).one_or_none()
    if row is None:
        raise ApiError(404, "not_found")
    return Receiver(**row._mapping)


async def _lock_own_file(connection: AsyncConnection, file_id: UUID, owner: User) -> None:
    found = await connection.scalar(
        text("""
            SELECT 1 FROM files WHERE id = :id AND owner_id = :owner AND state = 'ready'
            FOR SHARE
        """),
        {"id": file_id, "owner": owner.id},
    )
    if not found:
        raise ApiError(404, "not_found")


class ShareEntry(Message):
    user_id: UUID
    username: str
    created_at: datetime


@router.get("/files/{file_id}/shares")
async def list_shares(file_id: UUID, sender: FileUser, services: ServicesDep) -> list[ShareEntry]:
    async with services.engine.begin() as connection:
        await _lock_own_file(connection, file_id, sender)
        rows = await connection.execute(
            text("""
                SELECT u.id AS user_id, u.username, k.created_at
                FROM file_keys k JOIN users u ON u.id = k.receiver_id
                WHERE k.file_id = :id AND k.receiver_id <> :owner ORDER BY u.username
            """),
            {"id": file_id, "owner": sender.id},
        )
        return [ShareEntry(**row) for row in rows.mappings()]


class ShareRequest(Message):
    receiver_id: UUID
    wrapped_key: WrappedKey


@router.post("/files/{file_id}/shares", status_code=204)
async def share_file(
    file_id: UUID, body: ShareRequest, sender: FileUser, services: ServicesDep
) -> None:
    try:
        async with services.engine.begin() as connection:
            await _lock_own_file(connection, file_id, sender)
            receiver = await connection.scalar(
                text("""
                    SELECT 1 FROM users
                    WHERE id = :id AND state = 'active' AND role = 'user' FOR SHARE
                """),
                {"id": body.receiver_id},
            )
            if not receiver:
                raise ApiError(404, "receiver_not_found")
            await _save_key(connection, file_id, sender.id, body.receiver_id, body.wrapped_key)
            await _audit_file(connection, "file.shared", sender, file_id, body.receiver_id)
    except IntegrityError:
        raise ApiError(409, "already_shared") from None


@router.delete("/files/{file_id}/shares/{receiver_id}", status_code=204)
async def remove_share(
    file_id: UUID, receiver_id: UUID, sender: FileUser, services: ServicesDep
) -> None:
    async with services.engine.begin() as connection:
        await _lock_own_file(connection, file_id, sender)
        if receiver_id == sender.id:
            raise ApiError(409, "cannot_remove_owner")
        removed = await connection.scalar(
            text("""
                DELETE FROM file_keys WHERE file_id = :file_id AND receiver_id = :receiver
                RETURNING 1
            """),
            {"file_id": file_id, "receiver": receiver_id},
        )
        if not removed:
            raise ApiError(404, "not_found")
        await _audit_file(connection, "file.share_removed", sender, file_id, receiver_id)
