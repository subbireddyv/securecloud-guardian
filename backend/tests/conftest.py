"""Fixtures for tests that use the real database, login service and storage nodes."""

import asyncio
import hashlib
import os
import secrets
from collections.abc import AsyncIterator, Awaitable, Callable, Iterator
from contextlib import AsyncExitStack
from dataclasses import dataclass
from datetime import timedelta
from typing import Any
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
from app.opaque import LoginStart, OpaqueRefusedError
from app.services import Services

ORIGIN = "http://localhost:8090"
MANY = "100000/minute"
PROOF = b"p" * 32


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
        lookup_limit=MANY,
        upload_limit=MANY,
        general_limit=MANY,
        max_new_accounts_per_hour=100_000,
        max_waiting_accounts=100_000,
        cleanup_interval_seconds=3600,
    )
    app = create_app(settings)
    async with app.router.lifespan_context(app):
        yield app


@pytest.fixture
async def restore_settings(app: FastAPI) -> AsyncIterator[None]:
    """For tests that change the settings, because the other tests use the same database."""
    engine = app.state.services.engine
    async with engine.connect() as connection:
        before = (await connection.execute(text("SELECT * FROM app_settings"))).one()
    yield
    async with engine.begin() as connection:
        await connection.execute(
            text("""
                UPDATE app_settings SET open_sign_up = :open_sign_up,
                    user_storage_limit = :user_storage_limit,
                    total_storage_limit = :total_storage_limit
            """),
            dict(before._mapping),
        )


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

        async def create(
            role: Role,
            state: str = "active",
            proof_hash: bytes = b"",
            contact: dict[str, str] | None = None,
        ) -> Person:
            user_id, token = uuid4(), secrets.token_urlsafe(32)
            username = f"{role}-{user_id.hex[:12]}"
            async with services.engine.begin() as connection:
                await connection.execute(
                    text("""
                        INSERT INTO users (id, username, role, state, public_key,
                            encrypted_private_key, share2, recovery_proof_hash)
                        VALUES (:id, :username, :role, :state, :public_key,
                            :record, :share, :proof_hash)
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
                names = {"username": username, **(contact or {})}
                for kind, name in names.items():
                    await connection.execute(
                        text("""
                            INSERT INTO login_names
                            VALUES (:name, :kind, :user_id, :record, :share1)
                        """),
                        {
                            "name": name,
                            "kind": kind,
                            "user_id": user_id,
                            "record": f"{kind} record",
                            "share1": os.urandom(40),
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
        assert (await send_chunk(sender, upload, number)).status_code == 200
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


class FakeOpaque:
    """Accepts the text "right". The real protocol is tested in the browser tests."""

    async def register(self, username: str, registration_request: str) -> str:
        return "response"

    async def start_login(self, username: str, record: str | None, request: str) -> LoginStart:
        return LoginStart(response="response", state="known" if record else "unknown")

    async def finish_login(self, state: str, request: str) -> None:
        await asyncio.sleep(0.01)
        if state != "known" or request != "right":
            raise OpaqueRefusedError


@pytest.fixture
def fake_opaque(services: Services, monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setattr(services, "opaque", FakeOpaque())
    yield


def new_name() -> str:
    return f"user-{uuid4().hex[:12]}"


def new_contact() -> dict[str, str]:
    number = uuid4().int % 10**10
    return {"email": f"{uuid4().hex[:12]}@example.com", "phone": f"+1{number:010d}"}


def requests_for(*kinds: str) -> dict[str, str]:
    return dict.fromkeys(kinds, "request")


def logins_for(*kinds: str) -> dict[str, dict[str, str]]:
    return {
        kind: {
            "registrationRecord": f"new {kind} record",
            "encryptedShare1": encode(os.urandom(62)),
        }
        for kind in kinds
    }


async def log_in(client: httpx.AsyncClient, username: str, answer: str = "right") -> httpx.Response:
    started = await client.post(
        "/api/login/start", json={"loginName": username, "loginRequest": "request"}
    )
    assert started.status_code == 200
    login_id = started.json()["loginId"]
    return await client.post("/api/login/finish", json={"loginId": login_id, "loginFinish": answer})


async def entries(services: Services, target: object) -> list[Any]:
    async with services.engine.connect() as connection:
        return list(
            await connection.scalars(
                text("SELECT action FROM audit_log WHERE target_id = :id ORDER BY id"),
                {"id": target},
            )
        )
