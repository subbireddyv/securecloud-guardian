import asyncio
import hashlib
import os
from collections.abc import Iterator
from datetime import timedelta
from typing import Any
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import text

from app.cleanup import clean_up
from app.invites import create_invite
from app.messages import encode, normalize_username
from app.opaque import LoginStart, OpaqueRefusedError
from app.services import Services
from tests.conftest import NewPerson, Person

pytestmark = pytest.mark.anyio

PROOF = b"p" * 32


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


@pytest.fixture(autouse=True)
def fake_opaque(services: Services, monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setattr(services, "opaque", FakeOpaque())
    yield


def new_name() -> str:
    return f"user-{uuid4().hex[:12]}"


def sign_up_body(token: str, username: str, proof: bytes = PROOF) -> dict[str, str]:
    return {
        "inviteToken": token,
        "username": username,
        "registrationRecord": "record",
        "publicKey": encode(os.urandom(65)),
        "encryptedPrivateKey": encode(os.urandom(100)),
        "encryptedShare1": encode(os.urandom(62)),
        "share2": encode(os.urandom(33)),
        "recoveryProofHash": encode(hashlib.sha256(proof).digest()),
    }


def new_records(proof: bytes) -> dict[str, str]:
    return {
        "registrationRecord": "new record",
        "encryptedShare1": encode(os.urandom(62)),
        "share2": encode(os.urandom(33)),
        "recoveryProofHash": encode(hashlib.sha256(proof).digest()),
    }


async def log_in(client: httpx.AsyncClient, username: str, answer: str = "right") -> httpx.Response:
    started = await client.post(
        "/api/login/start", json={"username": username, "loginRequest": "request"}
    )
    assert started.status_code == 200
    login_id = started.json()["loginId"]
    return await client.post("/api/login/finish", json={"loginId": login_id, "loginFinish": answer})


async def recovery_token(client: httpx.AsyncClient, person: Person) -> str:
    body = {"username": person.username, "recoveryProof": encode(PROOF)}
    reply = await client.post("/api/recovery/start", json=body)
    assert reply.status_code == 200, reply.text
    token: str = reply.json()["recoveryToken"]
    return token


@pytest.fixture
async def person(new_person: NewPerson) -> Person:
    return await new_person("sender", "active", hashlib.sha256(PROOF).digest())


async def entries(services: Services, target: object) -> list[Any]:
    async with services.engine.connect() as connection:
        return list(
            await connection.scalars(
                text("SELECT action FROM audit_log WHERE target_id = :id ORDER BY id"),
                {"id": target},
            )
        )


async def test_sign_up_and_activation(services: Services, anyone: httpx.AsyncClient) -> None:
    token, _ = await create_invite(services, "receiver", None)
    username = new_name()
    start = {"inviteToken": token, "username": f" {username.upper()} ", "registrationRequest": "r"}
    started = (await anyone.post("/api/signup/start", json=start)).json()
    assert (started["username"], started["role"]) == (username, "receiver")
    reply = await anyone.post("/api/signup/finish", json=sign_up_body(token, username))
    assert reply.status_code == 204

    assert (await log_in(anyone, username)).status_code == 401
    activate = {"username": username, "recoveryProof": encode(b"x" * 32)}
    assert (await anyone.post("/api/signup/activate", json=activate)).status_code == 401
    activate["recoveryProof"] = encode(PROOF)
    assert (await anyone.post("/api/signup/activate", json=activate)).status_code == 204
    assert (await anyone.post("/api/signup/activate", json=activate)).status_code == 401

    reply = await log_in(anyone, username)
    assert reply.json()["userId"] == started["userId"]
    cookie = reply.headers["Set-Cookie"]
    for part in ("HttpOnly", "SameSite=strict", "Path=/api", "Max-Age=28800"):
        assert part in cookie
    assert await entries(services, started["userId"]) == [
        "invite.created",
        "user.signed_up",
        "user.activated",
        "login.succeeded",
    ]


async def test_an_invite_works_once_even_at_the_same_moment(
    services: Services, anyone: httpx.AsyncClient
) -> None:
    token, _ = await create_invite(services, "sender", None)
    bodies = [sign_up_body(token, new_name()) for _ in range(5)]
    replies = await asyncio.gather(
        *(anyone.post("/api/signup/finish", json=body) for body in bodies)
    )
    assert sorted(reply.status_code for reply in replies) == [204, 403, 403, 403, 403]


async def test_invites_that_are_expired_or_made_up(
    services: Services, anyone: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(services.settings, "invite_lifetime", timedelta(seconds=-1))
    expired, _ = await create_invite(services, "admin", None)
    for token in (expired, "x" * 43):
        start = {"inviteToken": token, "username": new_name(), "registrationRequest": "r"}
        assert (await anyone.post("/api/signup/start", json=start)).status_code == 403
        reply = await anyone.post("/api/signup/finish", json=sign_up_body(token, new_name()))
        assert reply.status_code == 403


async def test_a_taken_name_does_not_use_up_the_invite(
    services: Services, anyone: httpx.AsyncClient, person: Person
) -> None:
    token, _ = await create_invite(services, "sender", None)
    start = {"inviteToken": token, "username": person.username, "registrationRequest": "r"}
    assert (await anyone.post("/api/signup/start", json=start)).status_code == 409
    taken = sign_up_body(token, person.username)
    assert (await anyone.post("/api/signup/finish", json=taken)).status_code == 409
    free = sign_up_body(token, new_name())
    assert (await anyone.post("/api/signup/finish", json=free)).status_code == 204


async def test_accounts_that_were_not_activated_are_removed(
    services: Services, anyone: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    token, _ = await create_invite(services, "sender", None)
    username = new_name()
    await anyone.post("/api/signup/finish", json=sign_up_body(token, username))
    count = text("SELECT count(*) FROM users WHERE username = :username")
    for lifetime, expected in ((timedelta(hours=1), 1), (timedelta(0), 0)):
        monkeypatch.setattr(services.settings, "pending_account_lifetime", lifetime)
        await clean_up(services)
        async with services.engine.connect() as connection:
            assert await connection.scalar(count, {"username": username}) == expected


async def test_a_login_works_once_even_at_the_same_moment(
    anyone: httpx.AsyncClient, person: Person
) -> None:
    start = {"username": person.username, "loginRequest": "request"}
    login_id = (await anyone.post("/api/login/start", json=start)).json()["loginId"]
    body = {"loginId": login_id, "loginFinish": "right"}
    replies = await asyncio.gather(*(anyone.post("/api/login/finish", json=body) for _ in range(5)))
    assert sorted(reply.status_code for reply in replies) == [200, 401, 401, 401, 401]


async def test_a_failed_login_also_uses_up_the_state(
    anyone: httpx.AsyncClient, person: Person
) -> None:
    start = {"username": person.username, "loginRequest": "request"}
    login_id = (await anyone.post("/api/login/start", json=start)).json()["loginId"]
    for answer in ("wrong", "right"):
        body = {"loginId": login_id, "loginFinish": answer}
        assert (await anyone.post("/api/login/finish", json=body)).status_code == 401


async def test_every_failed_login_looks_the_same(
    services: Services, anyone: httpx.AsyncClient, person: Person, new_person: NewPerson
) -> None:
    disabled = await new_person("sender", "disabled")
    pending = await new_person("sender", "pending")
    replies = [
        await log_in(anyone, person.username, "wrong"),
        await log_in(anyone, new_name()),
        await log_in(anyone, disabled.username),
        await log_in(anyone, pending.username),
    ]
    assert {(reply.status_code, reply.text) for reply in replies} == {
        (401, '{"detail":"login_failed"}')
    }
    assert await entries(services, person.id) == ["login.failed"]


async def test_a_user_disabled_during_the_login_gets_no_session(
    anyone: httpx.AsyncClient, person: Person, new_person: NewPerson
) -> None:
    start = {"username": person.username, "loginRequest": "request"}
    login_id = (await anyone.post("/api/login/start", json=start)).json()["loginId"]
    admin = await new_person("admin")
    assert (await admin.client.post(f"/api/users/{person.id}/disable")).status_code == 204
    body = {"loginId": login_id, "loginFinish": "right"}
    assert (await anyone.post("/api/login/finish", json=body)).status_code == 401


async def test_an_old_password_does_not_work_if_a_recovery_ends_during_the_login(
    anyone: httpx.AsyncClient, person: Person
) -> None:
    start = {"username": person.username, "loginRequest": "request"}
    login_id = (await anyone.post("/api/login/start", json=start)).json()["loginId"]
    records = {**new_records(os.urandom(32)), "registrationRecord": "new-record"}
    body = {"recoveryToken": await recovery_token(anyone, person), **records}
    assert (await anyone.post("/api/recovery/finish", json=body)).status_code == 204
    finish = {"loginId": login_id, "loginFinish": "right"}
    assert (await anyone.post("/api/login/finish", json=finish)).status_code == 401


async def test_logout_and_disabling_end_the_session(person: Person, new_person: NewPerson) -> None:
    admin, other = await new_person("admin"), await new_person("sender")
    assert (await other.client.get("/api/files")).status_code == 200
    token = other.client.cookies["session"]
    assert (await other.client.post("/api/logout")).status_code == 204
    other.client.cookies.set("session", token)
    assert (await other.client.get("/api/files")).status_code == 401

    assert (await person.client.get("/api/files")).status_code == 200
    assert (await admin.client.post(f"/api/users/{person.id}/disable")).status_code == 204
    assert (await person.client.get("/api/files")).status_code == 401
    assert (await admin.client.post(f"/api/users/{person.id}/disable")).status_code == 404
    assert (await admin.client.post(f"/api/users/{admin.id}/disable")).status_code == 409


async def test_an_expired_session_is_refused(
    services: Services, anyone: httpx.AsyncClient, person: Person, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(services.settings, "session_lifetime", timedelta(seconds=0.2))
    reply = await log_in(anyone, person.username)
    anyone.cookies.set("session", reply.headers["Set-Cookie"].split(";")[0].split("=")[1])
    await asyncio.sleep(0.3)
    assert (await anyone.get("/api/files")).status_code == 401


async def test_recovery_replaces_the_records_and_ends_sessions(
    services: Services, anyone: httpx.AsyncClient, person: Person
) -> None:
    token = await recovery_token(anyone, person)
    new_password = {"recoveryToken": token, "registrationRequest": "request"}
    assert (await anyone.post("/api/recovery/password", json=new_password)).status_code == 200
    assert (await person.client.get("/api/files")).status_code == 200

    body = {"recoveryToken": token, **new_records(b"n" * 32)}
    assert (await anyone.post("/api/recovery/finish", json=body)).status_code == 204
    assert (await person.client.get("/api/files")).status_code == 401
    old = {"username": person.username, "recoveryProof": encode(PROOF)}
    assert (await anyone.post("/api/recovery/start", json=old)).status_code == 401
    assert await entries(services, person.id) == [
        "recovery.started",
        "recovery.finished",
        "recovery.failed",
    ]


async def test_a_recovery_works_once_even_at_the_same_moment(
    anyone: httpx.AsyncClient, person: Person
) -> None:
    same = await recovery_token(anyone, person)
    other = await recovery_token(anyone, person)
    replies = await asyncio.gather(
        *(
            anyone.post(
                "/api/recovery/finish", json={"recoveryToken": token, **new_records(os.urandom(32))}
            )
            for token in (same, same, other, other)
        )
    )
    assert sorted(reply.status_code for reply in replies) == [204, 401, 401, 401]


async def test_a_recovery_token_is_gone_after_use(
    anyone: httpx.AsyncClient, person: Person
) -> None:
    token = await recovery_token(anyone, person)
    body = {"recoveryToken": token, **new_records(os.urandom(32))}
    assert (await anyone.post("/api/recovery/finish", json=body)).status_code == 204
    again = {"recoveryToken": token, "registrationRequest": "request"}
    assert (await anyone.post("/api/recovery/password", json=again)).status_code == 401


async def test_every_failed_recovery_looks_the_same(
    anyone: httpx.AsyncClient, person: Person, new_person: NewPerson
) -> None:
    disabled = await new_person("sender", "disabled", hashlib.sha256(PROOF).digest())
    attempts = [
        (person.username, b"x" * 32),
        (new_name(), PROOF),
        (new_name(), bytes(32)),
        (disabled.username, PROOF),
    ]
    replies = [
        await anyone.post(
            "/api/recovery/start", json={"username": name, "recoveryProof": encode(proof)}
        )
        for name, proof in attempts
    ]
    assert {(reply.status_code, reply.text) for reply in replies} == {
        (401, '{"detail":"recovery_failed"}')
    }


async def test_the_audit_log_can_be_read_in_pages(new_person: NewPerson) -> None:
    admin = await new_person("admin")
    for _ in range(101):
        assert (await admin.client.post("/api/invites", json={"role": "sender"})).is_success
    first = (await admin.client.get("/api/audit")).json()
    assert len(first) == 100
    assert first[0]["actorId"] == str(admin.id)
    second = (await admin.client.get(f"/api/audit?before={first[-1]['id']}")).json()
    assert second[0]["id"] < first[-1]["id"]


@pytest.mark.parametrize("name", ["ab", "a" * 33, "with space", "émile", "a/b", "", "a\nb"])
def test_usernames_that_are_not_allowed(name: str) -> None:
    with pytest.raises(ValueError, match="username"):
        normalize_username(name)


def test_usernames_are_normalized() -> None:
    assert normalize_username("  Alice.B-1_x ") == "alice.b-1_x"
