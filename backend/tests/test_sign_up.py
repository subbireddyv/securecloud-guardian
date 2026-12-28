import asyncio
import hashlib
import os
from datetime import timedelta
from uuid import UUID

import httpx
import pytest
from sqlalchemy import text

from app.cleanup import clean_up
from app.invites import create_invite
from app.messages import encode
from app.services import Services
from tests.conftest import PROOF, NewPerson, entries, log_in, new_name

pytestmark = [pytest.mark.anyio, pytest.mark.usefixtures("fake_opaque")]


async def start(
    client: httpx.AsyncClient, username: str, invite: str | None = None
) -> httpx.Response:
    body = {"username": username, "registrationRequest": "request"}
    if invite:
        body["inviteToken"] = invite
    return await client.post("/api/signup/start", json=body)


async def finish(client: httpx.AsyncClient, token: str) -> httpx.Response:
    body = {
        "signUpToken": token,
        "registrationRecord": "record",
        "publicKey": encode(os.urandom(65)),
        "encryptedPrivateKey": encode(os.urandom(100)),
        "encryptedShare1": encode(os.urandom(62)),
        "share2": encode(os.urandom(33)),
        "recoveryProofHash": encode(hashlib.sha256(PROOF).digest()),
    }
    return await client.post("/api/signup/finish", json=body)


async def sign_up(
    client: httpx.AsyncClient, username: str, invite: str | None = None
) -> httpx.Response:
    started = await start(client, username, invite)
    return await finish(client, started.json()["signUpToken"]) if started.is_success else started


async def activate(client: httpx.AsyncClient, username: str, proof: bytes = PROOF) -> int:
    body = {"username": username, "recoveryProof": encode(proof)}
    return (await client.post("/api/signup/activate", json=body)).status_code


async def role_of(services: Services, username: str) -> str:
    async with services.engine.connect() as connection:
        role: str = await connection.scalar(
            text("SELECT role FROM users WHERE username = :name"), {"name": username}
        )
    return role


async def set_open_sign_up(services: Services, is_open: bool) -> None:
    async with services.engine.begin() as connection:
        await connection.execute(
            text("UPDATE app_settings SET open_sign_up = :open"), {"open": is_open}
        )


async def test_sign_up_without_an_invite(services: Services, anyone: httpx.AsyncClient) -> None:
    assert (await anyone.get("/api/signup")).json() == {"open": True}
    username = new_name()
    started = (await start(anyone, f" {username.upper()} ")).json()
    assert started["username"] == username
    assert (await finish(anyone, started["signUpToken"])).status_code == 204

    assert (await log_in(anyone, username)).status_code == 401
    assert await activate(anyone, username, b"x" * 32) == 401
    assert await activate(anyone, username) == 204
    assert await activate(anyone, username) == 401

    reply = await log_in(anyone, username)
    assert (reply.json()["userId"], reply.json()["role"]) == (started["userId"], "user")
    cookie = reply.headers["Set-Cookie"]
    for part in ("HttpOnly", "SameSite=strict", "Path=/api", "Max-Age=28800"):
        assert part in cookie
    assert await entries(services, UUID(started["userId"])) == [
        "user.signed_up",
        "user.activated",
        "login.succeeded",
    ]


@pytest.mark.parametrize("extra", [{"role": "admin"}, {"userId": "x"}, {"inviteToken": "x" * 43}])
async def test_nobody_can_ask_for_a_role(anyone: httpx.AsyncClient, extra: dict[str, str]) -> None:
    body = {"username": new_name(), "registrationRequest": "request", **extra}
    reply = await anyone.post("/api/signup/start", json=body)
    assert reply.status_code == (403 if "inviteToken" in extra else 422)


async def test_the_role_comes_from_the_invite(
    services: Services, anyone: httpx.AsyncClient, new_person: NewPerson
) -> None:
    admin = await new_person("admin")
    from_web = (await admin.client.post("/api/invites")).json()["token"]
    from_command, _ = await create_invite(services, "admin", None)
    for token, role in ((from_web, "user"), (from_command, "admin")):
        username = new_name()
        assert (await sign_up(anyone, username, token)).status_code == 204
        assert await role_of(services, username) == role


async def test_the_same_name_at_the_same_moment(
    services: Services, anyone: httpx.AsyncClient
) -> None:
    username = new_name()
    tokens = [(await start(anyone, username)).json()["signUpToken"] for _ in range(5)]
    replies = await asyncio.gather(*(finish(anyone, token) for token in tokens))
    assert sorted(reply.status_code for reply in replies) == [204, 409, 409, 409, 409]
    refused = next(reply for reply in replies if reply.status_code == 409)
    assert refused.json() == {"detail": "username_taken"}
    assert (await start(anyone, username)).status_code == 409


async def test_a_sign_up_token_works_once(anyone: httpx.AsyncClient) -> None:
    token = (await start(anyone, new_name())).json()["signUpToken"]
    replies = await asyncio.gather(*(finish(anyone, token) for _ in range(3)))
    assert sorted(reply.status_code for reply in replies) == [204, 403, 403]
    assert (await finish(anyone, "x" * 43)).json() == {"detail": "sign_up_expired"}


@pytest.mark.usefixtures("restore_settings")
async def test_invite_only(services: Services, anyone: httpx.AsyncClient) -> None:
    early = (await start(anyone, new_name())).json()["signUpToken"]
    await set_open_sign_up(services, False)
    assert (await anyone.get("/api/signup")).json() == {"open": False}
    reply = await start(anyone, new_name())
    assert (reply.status_code, reply.json()) == (403, {"detail": "invite_needed"})
    # Somebody who began before the change cannot finish after it.
    assert (await finish(anyone, early)).json() == {"detail": "invite_needed"}
    token, _ = await create_invite(services, "user", None)
    assert (await sign_up(anyone, new_name(), token)).status_code == 204


@pytest.mark.parametrize("limit", ["max_new_accounts_per_hour", "max_waiting_accounts"])
async def test_limits_on_new_accounts(
    services: Services, anyone: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch, limit: str
) -> None:
    condition = "true" if limit == "max_new_accounts_per_hour" else "state = 'pending'"
    async with services.engine.connect() as connection:
        now = await connection.scalar(text(f"SELECT count(*) FROM users WHERE {condition}"))  # noqa: S608
    monkeypatch.setattr(services.settings, limit, (now or 0) + 2)
    tokens = [(await start(anyone, new_name())).json()["signUpToken"] for _ in range(5)]
    replies = await asyncio.gather(*(finish(anyone, token) for token in tokens))
    assert sorted(reply.status_code for reply in replies) == [204, 204, 429, 429, 429]
    # An invite still works, so nobody can lock out invited people by filling the limit.
    token, _ = await create_invite(services, "user", None)
    assert (await sign_up(anyone, new_name(), token)).status_code == 204


async def test_an_invite_works_once_even_at_the_same_moment(
    services: Services, anyone: httpx.AsyncClient
) -> None:
    invite, _ = await create_invite(services, "user", None)
    tokens = [(await start(anyone, new_name(), invite)).json()["signUpToken"] for _ in range(5)]
    replies = await asyncio.gather(*(finish(anyone, token) for token in tokens))
    assert sorted(reply.status_code for reply in replies) == [204, 403, 403, 403, 403]


async def test_invites_that_are_expired_or_made_up(
    services: Services, anyone: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(services.settings, "invite_lifetime", timedelta(seconds=-1))
    expired, _ = await create_invite(services, "admin", None)
    for token in (expired, "x" * 43):
        reply = await start(anyone, new_name(), token)
        assert (reply.status_code, reply.json()) == (403, {"detail": "invite_not_valid"})


async def test_a_removed_invite_stops_a_sign_up_that_has_begun(
    services: Services, anyone: httpx.AsyncClient, new_person: NewPerson
) -> None:
    admin = await new_person("admin")
    invite, _ = await create_invite(services, "user", None)
    started = (await start(anyone, new_name(), invite)).json()
    path = f"/api/invites/{started['userId']}"
    assert (await admin.client.delete(path)).status_code == 204
    assert (await admin.client.delete(path)).status_code == 404
    assert (await finish(anyone, started["signUpToken"])).status_code == 403


async def test_a_taken_name_does_not_use_up_the_invite(
    services: Services, anyone: httpx.AsyncClient, new_person: NewPerson
) -> None:
    person = await new_person("user")
    invite, _ = await create_invite(services, "user", None)
    assert (await start(anyone, person.username, invite)).status_code == 409
    name = new_name()
    late = (await start(anyone, name, invite)).json()["signUpToken"]
    assert (await sign_up(anyone, name)).status_code == 204
    assert (await finish(anyone, late)).status_code == 409
    assert (await sign_up(anyone, new_name(), invite)).status_code == 204


async def test_accounts_that_were_not_activated_are_removed(
    services: Services, anyone: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    username = new_name()
    assert (await sign_up(anyone, username)).status_code == 204
    count = text("SELECT count(*) FROM users WHERE username = :username")
    for lifetime, expected in ((timedelta(hours=1), 1), (timedelta(0), 0)):
        monkeypatch.setattr(services.settings, "pending_account_lifetime", lifetime)
        await clean_up(services)
        async with services.engine.connect() as connection:
            assert await connection.scalar(count, {"username": username}) == expected
