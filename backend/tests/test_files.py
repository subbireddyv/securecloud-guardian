import asyncio
import hashlib
import json
import os
import time
from collections.abc import Callable
from datetime import timedelta
from pathlib import Path
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import text

from app.cleanup import clean_up
from app.file_format import CHUNK_BYTES, encrypted_chunk_size, encrypted_size, file_hash
from app.messages import encode
from app.nodes import Nodes
from app.repair import repair
from app.services import CHUNKS_AT_ONCE, Services
from tests.conftest import (
    NewPerson,
    Person,
    Upload,
    send_chunk,
    share,
    start_upload,
    upload_file,
)

pytestmark = pytest.mark.anyio

BreakNodes = Callable[..., None]


@pytest.fixture
async def sender(new_person: NewPerson) -> Person:
    return await new_person("user")


@pytest.fixture
def break_nodes(services: Services, monkeypatch: pytest.MonkeyPatch) -> BreakNodes:
    """Makes calls to some nodes fail. The other nodes stay real."""
    real = Nodes._call

    def apply(*broken: int) -> None:
        async def call(
            self: Nodes, method: str, node: int, path: str, content: bytes | None = None
        ) -> bytes | None:
            return None if node in broken else await real(self, method, node, path, content)

        monkeypatch.setattr(Nodes, "_call", call)

    return apply


async def finish(sender: Person, upload: Upload, **changes: str) -> httpx.Response:
    return await sender.client.post(
        f"/api/uploads/{upload.upload_id}/finish", json=upload.finish_body(**changes)
    )


async def download(person: Person, upload: Upload, number: int = 0) -> httpx.Response:
    return await person.client.get(f"/api/files/{upload.file_id}/chunks/{number}")


async def stored_pieces(services: Services, file_id: UUID, number: int = 0) -> int:
    found = [await services.nodes.read(node, file_id, number) for node in range(5)]
    return sum(piece is not None for piece in found)


def test_the_file_hash_matches_the_browser() -> None:
    v = json.loads(Path("tests/file_hash_vector.json").read_text())
    hashes = [hashlib.sha256(bytes.fromhex(chunk)).digest() for chunk in v["chunks"]]
    result = file_hash(UUID(v["fileId"]), bytes.fromhex(v["encryptedDetails"]), hashes)
    assert result.hex() == v["fileHash"]


@pytest.mark.parametrize(
    ("size", "chunks"), [(0, [16]), (CHUNK_BYTES, [4194320]), (CHUNK_BYTES + 1, [4194320, 17])]
)
def test_chunk_sizes(size: int, chunks: list[int]) -> None:
    assert [encrypted_chunk_size(size, number) for number in range(len(chunks))] == chunks
    assert encrypted_size(size) == sum(chunks)


@pytest.mark.parametrize("size", [0, 10, CHUNK_BYTES + 1])
async def test_upload_and_download(services: Services, sender: Person, size: int) -> None:
    upload = await upload_file(sender, size)
    assert len(upload.chunks) == (2 if size > CHUNK_BYTES else 1)
    for number, chunk in enumerate(upload.chunks):
        assert (await download(sender, upload, number)).content == chunk
        assert await stored_pieces(services, upload.file_id, number) == 5
    assert (await download(sender, upload, len(upload.chunks))).status_code == 404
    [entry] = (await sender.client.get("/api/files")).json()
    assert entry["encryptedDetails"] == encode(upload.details)
    assert (entry["size"], entry["missingPieces"]) == (size, [])


async def test_an_upload_id_works_once_even_at_the_same_moment(sender: Person) -> None:
    upload = await start_upload(sender)
    await send_chunk(sender, upload)
    replies = await asyncio.gather(*(finish(sender, upload) for _ in range(5)))
    assert sorted(reply.status_code for reply in replies) == [204, 409, 409, 409, 409]
    assert (await send_chunk(sender, upload)).json() == {"detail": "upload_finished"}


async def test_a_wrong_file_hash_is_refused_and_can_be_corrected(sender: Person) -> None:
    upload = await start_upload(sender)
    await send_chunk(sender, upload)
    reply = await finish(sender, upload, fileHash=encode(os.urandom(32)))
    assert (reply.status_code, reply.json()) == (422, {"detail": "wrong_file_hash"})
    other_details = encode(os.urandom(272))
    assert (await finish(sender, upload, encryptedDetails=other_details)).status_code == 422
    assert (await sender.client.get("/api/files")).json() == []
    assert (await finish(sender, upload)).status_code == 204


async def test_a_file_with_missing_chunks_cannot_be_finished(sender: Person) -> None:
    upload = await start_upload(sender, CHUNK_BYTES + 1)
    await send_chunk(sender, upload, 1)
    assert (await finish(sender, upload)).json() == {"detail": "chunks_missing"}


async def test_repeated_chunks(services: Services, sender: Person) -> None:
    upload = await start_upload(sender)
    same = await asyncio.gather(*(send_chunk(sender, upload) for _ in range(4)))
    assert [reply.status_code for reply in same] == [200] * 4
    original = upload.chunks[0]
    upload.chunks[0] = os.urandom(len(original))
    assert (await send_chunk(sender, upload)).json() == {"detail": "chunk_already_saved"}
    upload.chunks[0] = original
    await finish(sender, upload)
    assert (await download(sender, upload)).content == original
    assert not services.chunk_locks
    assert not services.active_writes


@pytest.mark.parametrize("change", [-1, 1])
async def test_chunks_of_the_wrong_size(sender: Person, change: int) -> None:
    upload = await start_upload(sender)
    upload.chunks[0] = os.urandom(len(upload.chunks[0]) + change)
    assert (await send_chunk(sender, upload)).json() == {"detail": "wrong_chunk_size"}


async def test_chunk_numbers_outside_the_file(sender: Person) -> None:
    upload = await start_upload(sender)
    for number, status in ((1, 400), (128, 422), (-1, 422)):
        path = f"/api/uploads/{upload.upload_id}/chunks/{number}"
        reply = await sender.client.put(path, content=upload.chunks[0])
        assert reply.status_code == status


@pytest.mark.parametrize("size", [-1, 400 * 1024 * 1024 + 1, "10", 1.5, None])
async def test_file_sizes_that_are_not_allowed(sender: Person, size: object) -> None:
    assert (await sender.client.post("/api/uploads", json={"size": size})).status_code == 422


async def test_the_largest_file_that_is_allowed(sender: Person) -> None:
    reply = await sender.client.post("/api/uploads", json={"size": 400 * 1024 * 1024})
    assert reply.status_code == 201


async def test_a_larger_file_from_before_the_limit_can_still_be_read(
    services: Services, sender: Person
) -> None:
    ids = {"file": uuid4(), "upload": uuid4(), "owner": sender.id}
    size = 512 * 1024 * 1024
    async with services.engine.begin() as connection:
        await connection.execute(
            text("""
                INSERT INTO files (id, owner_id, size, stored_size, chunks)
                VALUES (:file, :owner, :size, :size, 128)
            """),
            {**ids, "size": size},
        )
        await connection.execute(
            text("""
                INSERT INTO uploads (id, file_id, expires_at)
                VALUES (:upload, :file, now() + interval '1 hour')
            """),
            ids,
        )
    last = os.urandom(CHUNK_BYTES + 16)
    reply = await sender.client.put(f"/api/uploads/{ids['upload']}/chunks/127", content=last)
    assert reply.status_code == 200
    async with services.engine.begin() as connection:
        await connection.execute(
            text("""
                UPDATE files SET state = 'ready', encrypted_details = :bytes, file_hash = :bytes
                WHERE id = :file
            """),
            {**ids, "bytes": os.urandom(32)},
        )
        await connection.execute(
            text("""
                INSERT INTO file_keys (file_id, sender_id, receiver_id, wrapped_key)
                VALUES (:file, :owner, :owner, :key)
            """),
            {**ids, "key": os.urandom(113)},
        )
    [entry] = (await sender.client.get("/api/files")).json()
    assert entry["size"] == size
    path = f"/api/files/{ids['file']}/chunks/127"
    assert (await sender.client.get(path)).content == last


async def set_space_limit(services: Services, person: Person, limit: int) -> None:
    async with services.engine.begin() as connection:
        await connection.execute(
            text("UPDATE users SET storage_limit = :limit WHERE id = :id"),
            {"limit": limit, "id": person.id},
        )


async def test_the_storage_limit_counts_uploads_at_the_same_moment(
    services: Services, sender: Person
) -> None:
    await set_space_limit(services, sender, 2 * encrypted_size(100))
    start = [sender.client.post("/api/uploads", json={"size": 100}) for _ in range(5)]
    replies = await asyncio.gather(*start)
    assert sorted(reply.status_code for reply in replies) == [201, 201, 413, 413, 413]


@pytest.mark.usefixtures("restore_settings")
async def test_the_limit_for_the_whole_system(services: Services, new_person: NewPerson) -> None:
    people = [await new_person("user") for _ in range(5)]
    async with services.engine.begin() as connection:
        await connection.execute(
            text("""
                UPDATE app_settings SET total_storage_limit =
                    (SELECT coalesce(sum(stored_size), 0) FROM files) + :room
            """),
            {"room": 2 * encrypted_size(100)},
        )
    start = [person.client.post("/api/uploads", json={"size": 100}) for person in people]
    replies = await asyncio.gather(*start)
    assert sorted(reply.status_code for reply in replies) == [201, 201, 507, 507, 507]
    refused = next(reply for reply in replies if reply.status_code == 507)
    assert refused.json() == {"detail": "system_full"}


async def test_deleting_frees_space_and_removes_everything(
    services: Services, sender: Person, new_person: NewPerson
) -> None:
    receiver = await new_person("user")
    await set_space_limit(services, sender, encrypted_size(10))
    upload = await upload_file(sender)
    await share(sender, upload, receiver)
    assert (await sender.client.post("/api/uploads", json={"size": 10})).status_code == 413

    assert (await sender.client.delete(f"/api/files/{upload.file_id}")).status_code == 204
    assert await stored_pieces(services, upload.file_id) == 0
    for person in (sender, receiver):
        assert (await download(person, upload)).status_code == 404
        assert (await person.client.get("/api/files")).json() == []
    assert (await sender.client.post("/api/uploads", json={"size": 10})).status_code == 201


async def used_bytes(person: Person) -> int:
    used: int = (await person.client.get("/api/account")).json()["usedBytes"]
    return used


async def test_cancelling_an_upload_frees_its_space_at_once(
    services: Services, sender: Person
) -> None:
    await set_space_limit(services, sender, encrypted_size(10))
    upload = await start_upload(sender)
    await send_chunk(sender, upload)
    assert await used_bytes(sender) == encrypted_size(10)
    assert (await sender.client.post("/api/uploads", json={"size": 10})).status_code == 413
    path = f"/api/uploads/{upload.upload_id}"
    assert (await sender.client.delete(path)).status_code == 204
    assert await used_bytes(sender) == 0
    assert await stored_pieces(services, upload.file_id) == 0
    assert (await sender.client.delete(path)).status_code == 404
    assert (await finish(sender, upload)).status_code == 404

    ready = await upload_file(sender)
    late = await sender.client.delete(f"/api/uploads/{ready.upload_id}")
    assert (late.status_code, late.json()) == (409, {"detail": "upload_finished"})
    assert (await download(sender, ready)).status_code == 200


async def test_finishing_and_cancelling_at_the_same_moment(sender: Person) -> None:
    for _ in range(5):
        upload = await start_upload(sender)
        await send_chunk(sender, upload)
        path = f"/api/uploads/{upload.upload_id}"
        finished, cancelled = await asyncio.gather(
            finish(sender, upload), sender.client.delete(path)
        )
        assert (finished.status_code, cancelled.status_code) in {(204, 409), (404, 204)}
        status = 200 if finished.status_code == 204 else 404
        assert (await download(sender, upload)).status_code == status


async def test_an_upload_ends_with_the_last_session_of_its_user(
    services: Services, sender: Person, new_person: NewPerson
) -> None:
    admin, other = await new_person("admin"), await new_person("user")
    uploads = {person.id: await start_upload(person) for person in (sender, other)}
    for person in (sender, other):
        await send_chunk(person, uploads[person.id])
    assert (await sender.client.post("/api/logout")).status_code == 204
    assert await stored_pieces(services, uploads[sender.id].file_id) == 0
    assert await stored_pieces(services, uploads[other.id].file_id) == 5
    assert (await admin.client.post(f"/api/users/{other.id}/disable")).status_code == 204
    assert await stored_pieces(services, uploads[other.id].file_id) == 0


async def test_an_upload_ends_when_the_session_expires(services: Services, sender: Person) -> None:
    upload = await start_upload(sender)
    await clean_up(services)
    assert (await send_chunk(sender, upload)).status_code == 200
    async with services.engine.begin() as connection:
        await connection.execute(
            text("DELETE FROM sessions WHERE user_id = :id"), {"id": sender.id}
        )
    await clean_up(services)
    assert await stored_pieces(services, upload.file_id) == 0


async def test_deleting_is_repeated_until_every_node_answers(
    services: Services,
    sender: Person,
    break_nodes: BreakNodes,
) -> None:
    upload = await upload_file(sender)
    break_nodes(2)
    assert (await sender.client.delete(f"/api/files/{upload.file_id}")).status_code == 204
    assert (await download(sender, upload)).status_code == 404
    break_nodes()
    assert await stored_pieces(services, upload.file_id) == 1
    await clean_up(services)
    assert await stored_pieces(services, upload.file_id) == 0
    async with services.engine.connect() as connection:
        rows = text("SELECT count(*) FROM files WHERE id = :id")
        assert await connection.scalar(rows, {"id": upload.file_id}) == 0


async def test_one_broken_node_during_an_upload(
    services: Services, sender: Person, break_nodes: BreakNodes
) -> None:
    break_nodes(1)
    upload = await upload_file(sender)
    assert (await download(sender, upload)).content == upload.chunks[0]
    assert (await sender.client.get("/api/files")).json()[0]["missingPieces"] == [["node2"]]
    break_nodes()
    report = await repair(services)
    assert report.repaired >= 1
    assert await stored_pieces(services, upload.file_id) == 5
    assert (await sender.client.get("/api/files")).json()[0]["missingPieces"] == []


async def test_a_chunk_reply_names_the_nodes_that_stored_it(
    sender: Person, break_nodes: BreakNodes
) -> None:
    upload = await start_upload(sender, 2 * CHUNK_BYTES + 1)
    replies = []
    for number, broken in enumerate([0, 3, 3]):
        break_nodes(broken)
        replies.append((await send_chunk(sender, upload, number)).json())
    # The repeated chunk is not stored again, so its reply comes from the database.
    replies.append((await send_chunk(sender, upload, 0)).json())
    without_1 = {"storedOn": ["node2", "node3", "node4", "node5"]}
    without_4 = {"storedOn": ["node1", "node2", "node3", "node5"]}
    assert replies == [without_1, without_4, without_4, without_1]
    assert (await finish(sender, upload)).status_code == 204
    [entry] = (await sender.client.get("/api/files")).json()
    assert sorted(entry["missingPieces"]) == [["node1"], ["node4"]]


async def test_two_broken_nodes(sender: Person, break_nodes: BreakNodes) -> None:
    ready = await upload_file(sender)
    waiting = await start_upload(sender)
    break_nodes(0, 4)
    reply = await send_chunk(sender, waiting)
    assert (reply.status_code, reply.json()) == (503, {"detail": "not_enough_nodes"})
    assert (await finish(sender, waiting)).json() == {"detail": "chunks_missing"}
    assert (await download(sender, ready)).content == ready.chunks[0]
    break_nodes(0, 1, 4)
    assert (await download(sender, ready)).json() == {"detail": "not_enough_nodes"}
    break_nodes()
    assert (await send_chunk(sender, waiting)).status_code == 200


async def test_changed_pieces_are_ignored_and_repaired(services: Services, sender: Person) -> None:
    upload = await upload_file(sender)
    original = [await services.nodes.read(node, upload.file_id, 0) for node in range(5)]
    for node in (0, 3):
        assert await services.nodes.save(node, upload.file_id, 0, os.urandom(86))
    assert (await download(sender, upload)).content == upload.chunks[0]

    await repair(services)
    assert [await services.nodes.read(node, upload.file_id, 0) for node in range(5)] == original


async def test_repair_reports_chunks_that_are_lost(services: Services, sender: Person) -> None:
    upload = await upload_file(sender)
    before = (await repair(services)).lost_chunks
    for node in (0, 1, 2):
        await services.nodes.save(node, upload.file_id, 0, b"bad")
    assert (await repair(services)).lost_chunks == before + 1
    await sender.client.delete(f"/api/files/{upload.file_id}")


async def test_expired_uploads_are_removed(
    services: Services, sender: Person, monkeypatch: pytest.MonkeyPatch
) -> None:
    kept, unfinished = await upload_file(sender), await start_upload(sender)
    assert (await send_chunk(sender, unfinished)).status_code == 200
    monkeypatch.setattr(services.settings, "upload_lifetime", timedelta(seconds=0.5))
    expired = await start_upload(sender)
    assert (await send_chunk(sender, expired)).status_code == 200
    await asyncio.sleep(0.6)
    assert (await send_chunk(sender, expired)).status_code == 404
    assert (await finish(sender, expired)).status_code == 404
    await clean_up(services)
    assert await stored_pieces(services, expired.file_id) == 0
    assert (await download(sender, kept)).content == kept.chunks[0]
    assert (await finish(sender, unfinished)).status_code == 204


async def test_a_chunk_that_waited_too_long_leaves_nothing_behind(
    services: Services, sender: Person, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(services.settings, "upload_lifetime", timedelta(seconds=0.3))
    upload = await start_upload(sender)
    for _ in range(CHUNKS_AT_ONCE):
        await services.chunk_slots.acquire()
    waiting = asyncio.create_task(send_chunk(sender, upload))
    await asyncio.sleep(0.4)
    await clean_up(services)
    for _ in range(CHUNKS_AT_ONCE):
        services.chunk_slots.release()
    assert (await waiting).status_code == 404
    assert await stored_pieces(services, upload.file_id) == 0


async def test_cleanup_waits_for_a_chunk_that_is_being_saved(
    services: Services, sender: Person, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(services.settings, "upload_lifetime", timedelta(seconds=0.3))
    upload = await start_upload(sender)
    real_save = services.nodes.save_all

    async def slow_save(*args: object) -> list[bool]:
        await asyncio.sleep(0.5)
        await clean_up(services)
        return await real_save(*args)  # type: ignore[arg-type]

    monkeypatch.setattr(services.nodes, "save_all", slow_save)
    assert (await send_chunk(sender, upload)).status_code == 404
    await clean_up(services)
    assert await stored_pieces(services, upload.file_id) == 0


async def test_sharing_and_removing(sender: Person, new_person: NewPerson) -> None:
    receiver, admin = await new_person("user"), await new_person("admin")
    disabled = await new_person("user", "disabled")
    upload = await upload_file(sender)
    shares = f"/api/files/{upload.file_id}/shares"

    assert (await sender.client.get(f"/api/receivers/{receiver.username}")).status_code == 200
    for person in (admin, disabled):
        assert (await sender.client.get(f"/api/receivers/{person.username}")).status_code == 404
        assert (await share(sender, upload, person)).status_code == 404
    assert (await share(sender, upload, receiver)).status_code == 204
    assert (await share(sender, upload, receiver)).status_code == 409
    assert (await share(sender, upload, sender)).status_code == 409
    listed = (await sender.client.get(shares)).json()
    assert [entry["username"] for entry in listed] == [receiver.username]
    [own] = (await sender.client.get("/api/files")).json()
    assert own["sharedWith"] == [receiver.username]
    [entry] = (await receiver.client.get("/api/files")).json()
    assert (entry["senderId"], entry["sharedWith"]) == (str(sender.id), [])
    assert (await download(receiver, upload)).status_code == 200

    assert (await sender.client.delete(f"{shares}/{sender.id}")).status_code == 409
    assert (await sender.client.delete(f"{shares}/{receiver.id}")).status_code == 204
    assert (await sender.client.delete(f"{shares}/{receiver.id}")).status_code == 404
    assert (await download(receiver, upload)).status_code == 404
    assert (await receiver.client.get("/api/files")).json() == []


async def test_shares_of_a_disabled_sender_stay_available(
    sender: Person, new_person: NewPerson
) -> None:
    receiver, admin = await new_person("user"), await new_person("admin")
    upload = await upload_file(sender)
    await share(sender, upload, receiver)
    await admin.client.post(f"/api/users/{sender.id}/disable")
    assert (await download(receiver, upload)).content == upload.chunks[0]


async def test_audit_entries_for_a_file(
    services: Services, sender: Person, new_person: NewPerson
) -> None:
    receiver = await new_person("user")
    upload = await upload_file(sender)
    await share(sender, upload, receiver)
    await download(receiver, upload)
    await sender.client.delete(f"/api/files/{upload.file_id}/shares/{receiver.id}")
    await sender.client.delete(f"/api/files/{upload.file_id}")
    cancelled = await start_upload(sender)
    await sender.client.delete(f"/api/uploads/{cancelled.upload_id}")
    async with services.engine.connect() as connection:
        rows = await connection.execute(
            text(
                "SELECT action, actor_id, details FROM audit_log "
                "WHERE target_id IN (:id, :cancelled) ORDER BY id"
            ),
            {"id": upload.file_id, "cancelled": cancelled.file_id},
        )
    assert [tuple(row) for row in rows] == [
        ("file.uploaded", sender.id, {"size": 10}),
        ("file.shared", sender.id, {"size": 10, "receiver": str(receiver.id)}),
        ("file.download_started", receiver.id, {"size": 10}),
        ("file.share_removed", sender.id, {"size": 10, "receiver": str(receiver.id)}),
        ("file.deleted", sender.id, {"size": 10}),
        ("upload.cancelled", sender.id, {"size": 10}),
    ]


async def test_a_download_is_recorded_once_and_cannot_be_hidden(
    services: Services, sender: Person
) -> None:
    upload = await upload_file(sender, CHUNK_BYTES + 1)

    async def recorded() -> int:
        async with services.engine.connect() as connection:
            count: int | None = await connection.scalar(
                text("""
                    SELECT count(*) FROM audit_log
                    WHERE target_id = :id AND action = 'file.download_started'
                """),
                {"id": upload.file_id},
            )
        return count or 0

    # Leaving out the first chunk does not avoid the entry.
    assert (await download(sender, upload, 1)).status_code == 200
    assert await recorded() == 1
    assert (await download(sender, upload, 1)).status_code == 200
    assert await recorded() == 1
    for number in (0, 1):
        await download(sender, upload, number)
    assert await recorded() == 2


async def test_large_chunks_do_not_block_other_requests(
    app: FastAPI, sender: Person, anyone: httpx.AsyncClient
) -> None:
    upload = await start_upload(sender, 12 * CHUNK_BYTES)
    work = asyncio.gather(*(send_chunk(sender, upload, number) for number in range(12)))
    slowest = 0.0
    while not work.done():
        started = time.monotonic()
        assert (await anyone.get("/api/health/live")).status_code == 200
        slowest = max(slowest, time.monotonic() - started)
        await asyncio.sleep(0.005)
    assert all(reply.status_code == 200 for reply in await work)
    # Generous, so a busy computer does not fail the test. Blocking takes far longer.
    assert slowest < 0.5


async def test_only_the_owner_gets_the_encrypted_folder(new_person: NewPerson) -> None:
    owner, receiver = await new_person("user"), await new_person("user")
    folder = encode(os.urandom(256 + 29))
    upload = await start_upload(owner)
    assert (await send_chunk(owner, upload)).status_code == 200
    path = f"/api/uploads/{upload.upload_id}/finish"
    for size, status in ((256, 400), (29, 400), (4352 + 29, 422)):
        body = upload.finish_body(encryptedFolder=encode(os.urandom(size)))
        assert (await owner.client.post(path, json=body)).status_code == status
    body = upload.finish_body(encryptedFolder=folder)
    assert (await owner.client.post(path, json=body)).status_code == 204
    assert (await share(owner, upload, receiver)).status_code == 204
    without = await upload_file(owner)
    folders = {
        entry["id"]: entry["encryptedFolder"]
        for entry in (await owner.client.get("/api/files")).json()
    }
    assert folders == {str(upload.file_id): folder, str(without.file_id): None}
    [shared] = (await receiver.client.get("/api/files")).json()
    assert shared["encryptedFolder"] is None
