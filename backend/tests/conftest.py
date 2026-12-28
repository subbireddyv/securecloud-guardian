"""Fixtures for tests that use the real database, login service and storage nodes."""

import hashlib
import os
import secrets
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import AsyncExitStack
from dataclasses import dataclass
from datetime import timedelta
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import text

from app.access import Role, hash_token
from app.config import Settings
from app.file_format import encrypted_chunk_size, file_hash
from app.main import create_app
from app.messages import encode
from app.services import Services

ORIGIN = "http://localhost:8090"
MANY = "100000/minute"


@dataclass
class Person:
    id: UUID
    username: str
    client: httpx.AsyncClient


NewPerson = Callable[..., Awaitable[Person]]


@pytest.fixture(scope="session")
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture(scope="session")
async def app(anyio_backend: str) -> AsyncIterator[FastAPI]:
    settings = Settings(
        login_limit=MANY,
        signup_limit=MANY,
        recovery_limit=MANY,
        upload_limit=MANY,
        general_limit=MANY,
        cleanup_interval_seconds=3600,
    )
    app = create_app(settings)
    async with app.router.lifespan_context(app):
        yield app


@pytest.fixture
def services(app: FastAPI) -> Services:
    services: Services = app.state.services
    return services


def new_client(app: FastAPI) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app), base_url=ORIGIN, headers={"Origin": ORIGIN}
    )


@pytest.fixture
async def anyone(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    async with new_client(app) as client:
        yield client


@pytest.fixture
async def new_person(app: FastAPI, services: Services) -> AsyncIterator[NewPerson]:
    """Creates a logged-in user directly in the database."""
    async with AsyncExitStack() as stack:

        async def create(role: Role, state: str = "active", proof_hash: bytes = b"") -> Person:
            user_id, token = uuid4(), secrets.token_urlsafe(32)
            username = f"{role}-{user_id.hex[:12]}"
            async with services.engine.begin() as connection:
                await connection.execute(
                    text("""
                        INSERT INTO users (id, username, role, state, opaque_record, public_key,
                            encrypted_private_key, encrypted_share1, share2, recovery_proof_hash)
                        VALUES (:id, :username, :role, :state, 'record', :public_key,
                            :record, :record, :share, :proof_hash)
                    """),
                    {
                        "id": user_id,
                        "username": username,
                        "role": role,
                        "state": state,
                        "public_key": os.urandom(65),
                        "record": os.urandom(40),
                        "share": os.urandom(33),
                        "proof_hash": proof_hash or os.urandom(32),
                    },
                )
                await connection.execute(
                    text("INSERT INTO sessions VALUES (:token, :user_id, now() + :lifetime)"),
                    {
                        "token": hash_token(token),
                        "user_id": user_id,
                        "lifetime": timedelta(hours=1),
                    },
                )
            client = await stack.enter_async_context(new_client(app))
            client.cookies.set("session", token)
            return Person(user_id, username, client)

        yield create


@dataclass
class Upload:
    upload_id: str
    file_id: UUID
    chunks: list[bytes]
    details: bytes

    def finish_body(self, **changes: str) -> dict[str, str]:

        hashes = [hashlib.sha256(chunk).digest() for chunk in self.chunks]
        return {
            "encryptedDetails": encode(self.details),
            "fileHash": encode(file_hash(self.file_id, self.details, hashes)),
            "wrappedKey": encode(os.urandom(113)),
            **changes,
        }


async def start_upload(sender: Person, size: int = 10) -> Upload:
    reply = await sender.client.post("/api/uploads", json={"size": size})
    assert reply.status_code == 201, reply.text
    file_id = UUID(reply.json()["fileId"])
    count = max(1, -(-size // (4 * 1024 * 1024)))
    chunks = [os.urandom(encrypted_chunk_size(size, number)) for number in range(count)]
    return Upload(reply.json()["uploadId"], file_id, chunks, os.urandom(256 + 16))


async def send_chunk(sender: Person, upload: Upload, number: int = 0) -> httpx.Response:
    return await sender.client.put(
        f"/api/uploads/{upload.upload_id}/chunks/{number}", content=upload.chunks[number]
    )


async def upload_file(sender: Person, size: int = 10) -> Upload:
    upload = await start_upload(sender, size)
    for number in range(len(upload.chunks)):
        assert (await send_chunk(sender, upload, number)).status_code == 204
    reply = await sender.client.post(
        f"/api/uploads/{upload.upload_id}/finish", json=upload.finish_body()
    )
    assert reply.status_code == 204, reply.text
    return upload


async def share(owner: Person, upload: Upload, receiver: Person) -> httpx.Response:
    return await owner.client.post(
        f"/api/files/{upload.file_id}/shares",
        json={"receiverId": str(receiver.id), "wrappedKey": encode(os.urandom(113))},
    )
