"""Personal details, and deleting an account."""

import asyncio
import hashlib
from typing import Any

import httpx
import pytest
from sqlalchemy import text

from app.cleanup import clean_up
from app.messages import encode
from app.nodes import Nodes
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
    share,
    start_upload,
    upload_file,
)

pytestmark = [pytest.mark.anyio, pytest.mark.usefixtures("fake_opaque")]


async def password_proof(person: Person, answer: str = "right") -> dict[str, str]:
    body = {"loginName": person.username, "loginRequest": "request"}
    login_id = (await person.client.post("/api/login/start", json=body)).json()["loginId"]
    return {"loginId": login_id, "loginFinish": answer}


async def start_change(
    person: Person, contact: dict[str, str], answer: str = "right"
) -> httpx.Response:
    body: dict[str, Any] = {
        **await password_proof(person, answer),
        **contact,
        "registrationRequests": requests_for(*contact),
    }
    return await person.client.post("/api/account/contact/start", json=body)


async def change_contact(person: Person, contact: dict[str, str]) -> httpx.Response:
    started = await start_change(person, contact)
    if not started.is_success:
        return started
    body = {"changeToken": started.json()["changeToken"], "logins": logins_for(*contact)}
    return await person.client.post("/api/account/contact/finish", json=body)


async def delete_account(person: Person, answer: str = "right") -> httpx.Response:
    body = await password_proof(person, answer)
    return await person.client.post("/api/account/delete", json=body)


async def test_an_old_account_can_add_its_details(
    services: Services, anyone: httpx.AsyncClient, new_person: NewPerson
) -> None:
    person = await new_person("user")
    empty = (await person.client.get("/api/account")).json()
    assert [empty[key] for key in ("firstName", "lastName", "email", "phone")] == [None] * 4
    for name in ("Maya", "Mia"):
        body = {"firstName": f" {name} ", "lastName": "Example"}
        assert (await person.client.put("/api/account/name", json=body)).status_code == 204
    contact = new_contact()
    assert (await change_contact(person, contact)).status_code == 204
    account = (await person.client.get("/api/account")).json()
    assert (account["firstName"], account["lastName"]) == ("Mia", "Example")
    assert {key: account[key] for key in contact} == contact
    for name in (person.username, *contact.values()):
        assert (await log_in(anyone, name)).status_code == 200

    # The old address is free again, and somebody else can use it.
    newer = {"email": new_contact()["email"]}
    assert (await change_contact(person, newer)).status_code == 204
    assert (await log_in(anyone, contact["email"])).status_code == 401
    assert (await log_in(anyone, contact["phone"])).status_code == 200
    other = await new_person("user")
    assert (await change_contact(other, {"email": contact["email"]})).status_code == 204
    # The audit log says that something changed, but never what.
    async with services.engine.connect() as connection:
        log = str((await connection.execute(text("SELECT * FROM audit_log"))).all())
    for secret in ("Maya", "Mia", *contact.values(), newer["email"]):
        assert secret not in log


async def test_a_new_email_or_phone_needs_the_password(
    services: Services, new_person: NewPerson
) -> None:
    person, other = await new_person("user"), await new_person("user", contact=new_contact())
    contact = new_contact()
    reply = await start_change(person, contact, "wrong")
    assert (reply.status_code, reply.json()) == (403, {"detail": "password_wrong"})
    assert await entries(services, person.id) == ["login.failed"]
    taken = (await other.client.get("/api/account")).json()
    for kind in ("email", "phone"):
        reply = await start_change(person, {kind: taken[kind]})
        assert (reply.status_code, reply.json()) == (409, {"detail": f"{kind}_taken"})
    assert (await start_change(person, {})).status_code == 400
    token = (await start_change(person, contact)).json()["changeToken"]
    body = {"changeToken": token, "logins": logins_for(*contact)}
    assert (await other.client.post("/api/account/contact/finish", json=body)).status_code == 403


async def test_two_people_cannot_get_the_same_email_at_the_same_moment(
    new_person: NewPerson,
) -> None:
    people = [await new_person("user") for _ in range(4)]
    contact = {"email": new_contact()["email"]}
    tokens = [(await start_change(person, contact)).json()["changeToken"] for person in people]
    replies = await asyncio.gather(
        *(
            person.client.post(
                "/api/account/contact/finish",
                json={"changeToken": token, "logins": logins_for("email")},
            )
            for person, token in zip(people, tokens, strict=True)
        )
    )
    assert sorted(reply.status_code for reply in replies) == [204, 409, 409, 409]


async def count(services: Services, query: str, **values: object) -> int:
    async with services.engine.connect() as connection:
        found: int = await connection.scalar(text(f"SELECT count(*) FROM {query}"), values)  # noqa: S608
    return found


async def test_deleting_an_account_removes_everything(
    services: Services, anyone: httpx.AsyncClient, new_person: NewPerson
) -> None:
    contact = new_contact()
    person = await new_person("user", "active", hashlib.sha256(PROOF).digest(), contact)
    friend = await new_person("user")
    body = {"firstName": "Maya", "lastName": "Example"}
    assert (await person.client.put("/api/account/name", json=body)).status_code == 204
    own, received = await upload_file(person), await upload_file(friend)
    waiting = await start_upload(person)
    assert (await share(person, own, friend)).status_code == 204
    assert (await share(friend, received, person)).status_code == 204

    assert (await delete_account(person, "wrong")).status_code == 403
    assert (await person.client.get("/api/files")).status_code == 200
    reply = await delete_account(person)
    assert reply.status_code == 204, reply.text
    assert 'session=""' in reply.headers["Set-Cookie"]

    for table in ("sessions", "login_names", "user_details"):
        assert await count(services, f"{table} WHERE user_id = :id", id=person.id) == 0, table
    assert await count(services, "users WHERE id = :id", id=person.id) == 0
    assert await count(services, "file_keys WHERE receiver_id = :id", id=person.id) == 0
    for upload in (own, waiting):
        assert await count(services, "files WHERE id = :id", id=upload.file_id) == 0
        for node in range(5):
            assert await services.nodes.read(node, upload.file_id, 0) is None
    assert [file["id"] for file in (await friend.client.get("/api/files")).json()] == [
        str(received.file_id)
    ]
    for name in (person.username, *contact.values()):
        assert (await log_in(anyone, name)).status_code == 401
    recovery = {"loginName": person.username, "recoveryProof": encode(PROOF)}
    assert (await anyone.post("/api/recovery/start", json=recovery)).status_code == 401
    log = await entries(services, person.id)
    assert log.count("account.deleted") == 1
    async with services.engine.connect() as connection:
        entry = (
            await connection.execute(
                text("SELECT * FROM audit_log WHERE action = 'account.deleted' AND actor_id = :id"),
                {"id": person.id},
            )
        ).one()
    assert entry.details == {}


async def test_a_deleted_user_id_can_never_be_used_again(
    services: Services, anyone: httpx.AsyncClient, new_person: NewPerson
) -> None:
    contact = new_contact()
    person = await new_person("user", contact=contact)
    names = {"username": person.username, **new_contact()}
    body = {
        **names,
        "firstName": "Maya",
        "lastName": "Example",
        "registrationRequests": requests_for(*names),
    }
    assert (await delete_account(person)).status_code == 204
    reply = await anyone.post("/api/signup/start", json=body)
    assert (reply.status_code, reply.json()) == (409, {"detail": "username_taken"})
    # The email address and the phone number are free again.
    body.update(contact, username=new_name())
    assert (await anyone.post("/api/signup/start", json=body)).status_code == 200
    # Neither the name nor a hash that anybody can calculate is kept.
    async with services.engine.connect() as connection:
        hashes = set(await connection.scalars(text("SELECT name_hash FROM deleted_usernames")))
    assert hashlib.sha256(person.username.encode()).digest() not in hashes


async def test_pieces_on_a_node_that_is_down_are_deleted_later(
    services: Services, new_person: NewPerson, monkeypatch: pytest.MonkeyPatch
) -> None:
    person = await new_person("user")
    upload = await upload_file(person)
    real = Nodes._call

    async def call(nodes: Nodes, method: str, node: int, *rest: Any) -> bytes | None:
        return None if node == 2 else await real(nodes, method, node, *rest)

    with monkeypatch.context() as patch:
        patch.setattr(Nodes, "_call", call)
        assert (await delete_account(person)).status_code == 204
        await clean_up(services)
    assert await services.nodes.read(2, upload.file_id, 0) is not None
    assert await services.nodes.read(1, upload.file_id, 0) is None
    waiting = "files WHERE id = :id AND owner_id IS NULL"
    assert await count(services, waiting, id=upload.file_id) == 1
    await clean_up(services)
    assert await services.nodes.read(2, upload.file_id, 0) is None
    assert await count(services, "files WHERE id = :id", id=upload.file_id) == 0


async def test_an_upload_that_is_running_ends_with_the_account(
    services: Services, new_person: NewPerson
) -> None:
    person = await new_person("user")
    body = await password_proof(person)
    starts = [person.client.post("/api/uploads", json={"size": 10}) for _ in range(5)]
    deleted, *replies = await asyncio.gather(
        person.client.post("/api/account/delete", json=body), *starts
    )
    assert deleted.status_code == 204
    assert {reply.status_code for reply in replies} <= {201, 401}
    await clean_up(services)
    assert await count(services, "files WHERE owner_id = :id", id=person.id) == 0


async def test_the_last_admin_stays(services: Services, new_person: NewPerson) -> None:
    async with services.engine.begin() as connection:
        others = list(
            await connection.scalars(
                text("""
                    UPDATE users SET state = 'disabled'
                    WHERE role = 'admin' AND state = 'active' RETURNING id
                """)
            )
        )
    try:
        first, second = await new_person("admin"), await new_person("admin")
        replies = await asyncio.gather(delete_account(first), delete_account(second))
        assert sorted(reply.status_code for reply in replies) == [204, 409]
        refused = next(reply for reply in replies if reply.status_code == 409)
        assert refused.json() == {"detail": "last_admin"}
    finally:
        async with services.engine.begin() as connection:
            await connection.execute(
                text("UPDATE users SET state = 'active' WHERE id = ANY (:ids)"), {"ids": others}
            )


async def test_an_admin_who_closed_a_warning_can_leave(
    services: Services, new_person: NewPerson
) -> None:
    await new_person("admin")
    admin = await new_person("admin")
    assert (await delete_account(admin)).status_code == 204


async def test_an_admin_can_invite_an_admin_only_with_the_password(
    services: Services, anyone: httpx.AsyncClient, new_person: NewPerson
) -> None:
    admin, other = await new_person("admin"), await new_person("admin")
    path = "/api/invites/admin"
    for body in (await password_proof(admin, "wrong"), await password_proof(other)):
        reply = await admin.client.post(path, json=body)
        assert (reply.status_code, reply.json()) == (403, {"detail": "password_wrong"})
    assert await count(services, "audit_log WHERE actor_id = :id", id=admin.id) == 0
    reply = await admin.client.post(path, json=await password_proof(admin))
    assert reply.status_code == 201
    async with services.engine.connect() as connection:
        entry = (
            await connection.execute(
                text("""
                    SELECT a.action, a.details, i.role, i.expires_at - i.created_at AS lifetime
                    FROM audit_log a JOIN invites i ON i.user_id = a.target_id
                    WHERE a.actor_id = :id
                """),
                {"id": admin.id},
            )
        ).one()
    assert (entry.action, entry.details, entry.role) == (
        "invite.created",
        {"role": "admin"},
        "admin",
    )
    assert entry.lifetime == services.settings.admin_invite_lifetime


async def test_only_an_admin_sees_the_details_of_other_people(new_person: NewPerson) -> None:
    contact = new_contact()
    person = await new_person("user", contact=contact)
    body = {"firstName": "Maya", "lastName": "Example"}
    assert (await person.client.put("/api/account/name", json=body)).status_code == 204
    users = (await (await new_person("admin")).client.get("/api/users")).json()
    [found] = [user for user in users if user["id"] == str(person.id)]
    assert {key: found[key] for key in (*body, *contact)} == {**body, **contact}
    other = await new_person("user")
    reply = await other.client.get(f"/api/receivers/{person.username}")
    assert reply.json().keys() == {"userId", "username", "publicKey"}
