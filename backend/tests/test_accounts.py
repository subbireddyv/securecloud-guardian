import asyncio
import hashlib
import os
from datetime import timedelta
from typing import Any

import httpx
import pytest
from sqlalchemy import text

from app.access import Role
from app.cleanup import clean_up
from app.messages import encode, normalize_username
from app.services import Services
from tests.conftest import (
    PROOF,
    NewPerson,
    Person,
    entries,
    log_in,
    logins_for,
    new_contact,
    new_name,
    requests_for,
)

pytestmark = [pytest.mark.anyio, pytest.mark.usefixtures("fake_opaque")]


def new_records(proof: bytes, *kinds: str) -> dict[str, Any]:
    return {
        "logins": logins_for("username", *kinds),
        "share2": encode(os.urandom(33)),
        "recoveryProofHash": encode(hashlib.sha256(proof).digest()),
    }


async def recovery_token(client: httpx.AsyncClient, person: Person) -> str:
    body = {"loginName": person.username, "recoveryProof": encode(PROOF)}
    reply = await client.post("/api/recovery/start", json=body)
    assert reply.status_code == 200, reply.text
    token: str = reply.json()["recoveryToken"]
    return token


@pytest.fixture
async def person(new_person: NewPerson) -> Person:
    return await new_person("user", "active", hashlib.sha256(PROOF).digest())


async def test_a_login_works_once_even_at_the_same_moment(
    anyone: httpx.AsyncClient, person: Person
) -> None:
    start = {"loginName": person.username, "loginRequest": "request"}
    login_id = (await anyone.post("/api/login/start", json=start)).json()["loginId"]
    body = {"loginId": login_id, "loginFinish": "right"}
    replies = await asyncio.gather(*(anyone.post("/api/login/finish", json=body) for _ in range(5)))
    assert sorted(reply.status_code for reply in replies) == [200, 401, 401, 401, 401]


async def test_a_failed_login_also_uses_up_the_state(
    anyone: httpx.AsyncClient, person: Person
) -> None:
    start = {"loginName": person.username, "loginRequest": "request"}
    login_id = (await anyone.post("/api/login/start", json=start)).json()["loginId"]
    for answer in ("wrong", "right"):
        body = {"loginId": login_id, "loginFinish": answer}
        assert (await anyone.post("/api/login/finish", json=body)).status_code == 401


async def test_every_failed_login_looks_the_same(
    services: Services, anyone: httpx.AsyncClient, person: Person, new_person: NewPerson
) -> None:
    disabled = await new_person("user", "disabled")
    pending = await new_person("user", "pending")
    replies = [
        await log_in(anyone, person.username, "wrong"),
        await log_in(anyone, new_name()),
        await log_in(anyone, disabled.username),
        await log_in(anyone, pending.username),
        await log_in(anyone, "nobody@example.com"),
        await log_in(anyone, "+12025550199"),
        await log_in(anyone, "+"),
        await log_in(anyone, "a name that is \n not possible"),
        await log_in(anyone, person.username + "@example.com", "wrong"),
    ]
    assert {(reply.status_code, reply.text) for reply in replies} == {
        (401, '{"detail":"login_failed"}')
    }
    assert await entries(services, person.id) == ["login.failed"]


async def failed_logins(services: Services) -> list[tuple[Any, Any, Any]]:
    async with services.engine.connect() as connection:
        rows = await connection.execute(
            text("""
                SELECT actor_id, target_id, details FROM audit_log
                WHERE action = 'login.failed' ORDER BY id
            """)
        )
        return [tuple(row) for row in rows]


async def test_a_failed_login_for_an_unknown_name_is_recorded_without_the_name(
    services: Services, anyone: httpx.AsyncClient
) -> None:
    before = len(await failed_logins(services))
    assert (await log_in(anyone, "my.password-1")).status_code == 401
    assert (await failed_logins(services))[before:] == [(None, None, {})]


async def test_a_login_that_stops_halfway_is_recorded_as_failed(
    services: Services, anyone: httpx.AsyncClient, person: Person, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A browser notices a wrong password before the last step, and an attacker would stop there.
    await clean_up(services)
    monkeypatch.setattr(services.logins, "_lifetime", 0)
    start = {"loginName": person.username, "loginRequest": "request"}
    assert (await anyone.post("/api/login/start", json=start)).status_code == 200
    assert await entries(services, person.id) == []
    await clean_up(services)
    await clean_up(services)
    assert await entries(services, person.id) == ["login.failed"]


async def test_a_user_disabled_during_the_login_gets_no_session(
    anyone: httpx.AsyncClient, person: Person, new_person: NewPerson
) -> None:
    start = {"loginName": person.username, "loginRequest": "request"}
    login_id = (await anyone.post("/api/login/start", json=start)).json()["loginId"]
    admin = await new_person("admin")
    assert (await admin.client.post(f"/api/users/{person.id}/disable")).status_code == 204
    body = {"loginId": login_id, "loginFinish": "right"}
    assert (await anyone.post("/api/login/finish", json=body)).status_code == 401


async def test_an_old_password_does_not_work_if_a_recovery_ends_during_the_login(
    anyone: httpx.AsyncClient, person: Person
) -> None:
    start = {"loginName": person.username, "loginRequest": "request"}
    login_id = (await anyone.post("/api/login/start", json=start)).json()["loginId"]
    body = {"recoveryToken": await recovery_token(anyone, person), **new_records(os.urandom(32))}
    assert (await anyone.post("/api/recovery/finish", json=body)).status_code == 204
    finish = {"loginId": login_id, "loginFinish": "right"}
    assert (await anyone.post("/api/login/finish", json=finish)).status_code == 401


async def test_logout_and_disabling_end_the_session(person: Person, new_person: NewPerson) -> None:
    admin, other = await new_person("admin"), await new_person("user")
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
    new_password = {"recoveryToken": token, "registrationRequests": requests_for("username")}
    assert (await anyone.post("/api/recovery/password", json=new_password)).status_code == 200
    assert (await person.client.get("/api/files")).status_code == 200

    body = {"recoveryToken": token, **new_records(b"n" * 32)}
    assert (await anyone.post("/api/recovery/finish", json=body)).status_code == 204
    assert (await person.client.get("/api/files")).status_code == 401
    old = {"loginName": person.username, "recoveryProof": encode(PROOF)}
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
    again = {"recoveryToken": token, "registrationRequests": requests_for("username")}
    assert (await anyone.post("/api/recovery/password", json=again)).status_code == 401


async def start_login(client: httpx.AsyncClient, username: str) -> str:
    body = {"loginName": username, "loginRequest": "request"}
    login_id: str = (await client.post("/api/login/start", json=body)).json()["loginId"]
    return login_id


async def start_password_change(
    person: Person, answer: str = "right", login_id: str = ""
) -> httpx.Response:
    body = {
        "loginId": login_id or await start_login(person.client, person.username),
        "loginFinish": answer,
        "registrationRequests": requests_for("username"),
    }
    return await person.client.post("/api/password/start", json=body)


async def test_a_password_change_ends_the_other_sessions(
    services: Services, anyone: httpx.AsyncClient, person: Person
) -> None:
    other = await log_in(anyone, person.username)
    anyone.cookies.set("session", other.headers["Set-Cookie"].split(";")[0].split("=")[1])
    assert (await anyone.get("/api/files")).status_code == 200
    waiting = await start_login(person.client, person.username)

    started = (await start_password_change(person)).json()
    finish = {
        "changeToken": started["changeToken"],
        "logins": logins_for("username"),
    }
    assert (await person.client.post("/api/password/finish", json=finish)).status_code == 204
    assert (await person.client.post("/api/password/finish", json=finish)).status_code == 403
    assert (await person.client.get("/api/files")).status_code == 200
    assert (await anyone.get("/api/files")).status_code == 401
    # A login that began with the old password can no longer be finished.
    old = {"loginId": waiting, "loginFinish": "right"}
    assert (await anyone.post("/api/login/finish", json=old)).status_code == 401
    # The recovery code has not changed.
    await recovery_token(anyone, person)
    assert "password.changed" in await entries(services, person.id)


async def test_a_password_change_needs_the_current_password_of_the_same_user(
    services: Services, person: Person, new_person: NewPerson
) -> None:
    other = await new_person("user")
    wrong = await start_password_change(person, "wrong")
    assert (wrong.status_code, wrong.json()) == (403, {"detail": "password_wrong"})
    login_id = await start_login(person.client, person.username)
    assert (await start_password_change(other, login_id=login_id)).status_code == 403
    # Trying it with somebody else's login is recorded for that person.
    assert await entries(services, person.id) == ["login.failed", "login.failed"]

    token = (await start_password_change(person)).json()["changeToken"]
    finish = {
        "changeToken": token,
        "logins": logins_for("username"),
    }
    assert (await other.client.post("/api/password/finish", json=finish)).status_code == 403


async def start_new_code(
    person: Person, answer: str = "right", kinds: tuple[str, ...] = ("username",)
) -> httpx.Response:
    body = {
        "loginId": await start_login(person.client, person.username),
        "loginFinish": answer,
        "registrationRequests": requests_for(*kinds),
    }
    return await person.client.post("/api/account/recovery-code/start", json=body)


async def finish_new_code(person: Person, token: str, *kinds: str) -> httpx.Response:
    body = {"changeToken": token, **new_records(b"n" * 32, *kinds)}
    return await person.client.post("/api/account/recovery-code/finish", json=body)


async def accepts_code(client: httpx.AsyncClient, person: Person, proof: bytes) -> bool:
    body = {"loginName": person.username, "recoveryProof": encode(proof)}
    return (await client.post("/api/recovery/start", json=body)).status_code == 200


@pytest.mark.parametrize("role", ["user", "admin"])
async def test_a_new_recovery_code_replaces_the_old_one(
    services: Services, anyone: httpx.AsyncClient, new_person: NewPerson, role: Role
) -> None:
    contact = new_contact()
    person = await new_person(role, "active", hashlib.sha256(PROOF).digest(), contact)
    assert (await person.client.get("/api/account")).json()["recoveryCodeSaved"] is False
    recovery = await recovery_token(anyone, person)
    kinds = ("email", "phone")
    started = await start_new_code(person, kinds=("username", *kinds))
    assert started.status_code == 200
    # A page that is closed now changes nothing.
    assert (await log_in(anyone, person.username)).status_code == 200
    assert await accepts_code(anyone, person, PROOF)

    token = started.json()["changeToken"]
    assert (await finish_new_code(person, token, *kinds)).status_code == 204
    again = await finish_new_code(person, token, *kinds)
    assert (again.status_code, again.json()) == (403, {"detail": "recovery_code_expired"})
    assert not await accepts_code(anyone, person, PROOF)
    assert await accepts_code(anyone, person, b"n" * 32)
    # A recovery that began with the old code cannot finish.
    late = {"recoveryToken": recovery, **new_records(b"x" * 32, *kinds)}
    assert (await anyone.post("/api/recovery/finish", json=late)).status_code == 401
    # The password is the same, so this session goes on.
    assert (await person.client.get("/api/account")).json()["recoveryCodeSaved"] is True
    assert "recovery.code_changed" in await entries(services, person.id)


async def test_a_new_recovery_code_needs_the_password_of_the_same_user(
    services: Services, anyone: httpx.AsyncClient, person: Person, new_person: NewPerson
) -> None:
    wrong = await start_new_code(person, "wrong")
    assert (wrong.status_code, wrong.json()) == (403, {"detail": "password_wrong"})
    assert await entries(services, person.id) == ["login.failed"]
    token = (await start_new_code(person)).json()["changeToken"]
    other = await new_person("user")
    assert (await finish_new_code(other, token)).status_code == 403
    assert await accepts_code(anyone, person, PROOF)


async def test_a_new_recovery_code_covers_every_name(
    anyone: httpx.AsyncClient, new_person: NewPerson
) -> None:
    contact = new_contact()
    person = await new_person("user", "active", hashlib.sha256(PROOF).digest(), contact)
    assert (await start_new_code(person)).status_code == 400
    started = await start_new_code(person, kinds=("username", "email", "phone"))
    # Without its new first share, a login by email could no longer open the keys.
    assert (await finish_new_code(person, started.json()["changeToken"])).status_code == 403
    assert await accepts_code(anyone, person, PROOF)


async def test_a_password_change_and_a_new_code_cannot_overwrite_each_other(
    anyone: httpx.AsyncClient, person: Person
) -> None:
    code = (await start_new_code(person)).json()["changeToken"]
    second_code = (await start_new_code(person)).json()["changeToken"]
    password = (await start_password_change(person)).json()["changeToken"]
    assert (await finish_new_code(person, code)).status_code == 204
    finish = {"changeToken": password, "logins": logins_for("username")}
    assert (await person.client.post("/api/password/finish", json=finish)).status_code == 403
    assert (await finish_new_code(person, second_code)).status_code == 403
    assert await accepts_code(anyone, person, b"n" * 32)


async def test_two_tabs_cannot_overwrite_the_known_keys(person: Person) -> None:
    path = "/api/known-keys"
    assert (await person.client.get(path)).json() == {"version": 0, "record": None}
    records = [encode(os.urandom(200)) for _ in range(5)]
    replies = await asyncio.gather(
        *(person.client.put(path, json={"version": 0, "record": record}) for record in records)
    )
    assert sorted(reply.status_code for reply in replies) == [204, 409, 409, 409, 409]
    winner = [reply.status_code for reply in replies].index(204)
    assert (await person.client.get(path)).json() == {"version": 1, "record": records[winner]}
    assert (
        await person.client.put(path, json={"version": 1, "record": records[0]})
    ).status_code == 204
    large = encode(os.urandom(192 * 1024 + 1))
    assert (await person.client.put(path, json={"version": 2, "record": large})).status_code == 422


async def test_every_failed_recovery_looks_the_same(
    anyone: httpx.AsyncClient, person: Person, new_person: NewPerson
) -> None:
    disabled = await new_person("user", "disabled", hashlib.sha256(PROOF).digest())
    attempts = [
        (person.username, b"x" * 32),
        (new_name(), PROOF),
        (new_name(), bytes(32)),
        (disabled.username, PROOF),
    ]
    replies = [
        await anyone.post(
            "/api/recovery/start", json={"loginName": name, "recoveryProof": encode(proof)}
        )
        for name, proof in attempts
    ]
    assert {(reply.status_code, reply.text) for reply in replies} == {
        (401, '{"detail":"recovery_failed"}')
    }


@pytest.mark.parametrize("name", ["ab", "a" * 33, "with space", "émile", "a/b", "", "a\nb"])
def test_usernames_that_are_not_allowed(name: str) -> None:
    with pytest.raises(ValueError, match="username"):
        normalize_username(name)


def test_usernames_are_normalized() -> None:
    assert normalize_username("  Alice.B-1_x ") == "alice.b-1_x"


async def test_a_new_password_covers_every_name(
    services: Services, anyone: httpx.AsyncClient, new_person: NewPerson
) -> None:
    contact = new_contact()
    person = await new_person("user", "active", hashlib.sha256(PROOF).digest(), contact)
    body = {"loginName": contact["email"], "recoveryProof": encode(PROOF)}
    started = (await anyone.post("/api/recovery/start", json=body)).json()
    assert sorted(started["loginKinds"]) == ["email", "phone", "username"]
    assert started["username"] == person.username
    assert contact["phone"] not in str(started)

    token = started["recoveryToken"]
    partly = {"recoveryToken": token, "registrationRequests": requests_for("username", "email")}
    assert (await anyone.post("/api/recovery/password", json=partly)).status_code == 400
    # A name that keeps its old password must never be left behind.
    left = {"recoveryToken": token, **new_records(b"n" * 32, "email")}
    assert (await anyone.post("/api/recovery/finish", json=left)).status_code == 401
    token = await recovery_token(anyone, person)
    every = {"recoveryToken": token, **new_records(b"n" * 32, "email", "phone")}
    assert (await anyone.post("/api/recovery/finish", json=every)).status_code == 204
    async with services.engine.connect() as connection:
        records = await connection.scalars(
            text("SELECT opaque_record FROM login_names WHERE user_id = :id"), {"id": person.id}
        )
        assert set(records) == {"new username record", "new email record", "new phone record"}
