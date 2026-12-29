import asyncio
from uuid import UUID, uuid4

import pytest
from sqlalchemy import text

from app.access import hash_token
from app.cli import invite_admin
from app.services import Services
from tests.conftest import NewPerson, Person, entries, start_upload, upload_file

pytestmark = pytest.mark.anyio


@pytest.fixture
async def admin(new_person: NewPerson) -> Person:
    return await new_person("admin")


async def test_enabling_a_disabled_user(
    services: Services, admin: Person, new_person: NewPerson
) -> None:
    person = await new_person("user")
    enable = f"/api/users/{person.id}/enable"
    assert (await admin.client.post(enable)).status_code == 404
    assert (await admin.client.post(f"/api/users/{person.id}/disable")).status_code == 204
    assert (await person.client.get("/api/files")).status_code == 401
    assert (await admin.client.post(enable)).status_code == 204
    # The old session stays closed. A new login is needed.
    assert (await person.client.get("/api/files")).status_code == 401
    [found] = [
        u for u in (await admin.client.get("/api/users")).json() if u["id"] == str(person.id)
    ]
    assert found["state"] == "active"
    assert await entries(services, person.id) == ["user.disabled", "user.enabled"]


async def test_an_account_that_waits_cannot_be_activated_by_an_admin(
    admin: Person, new_person: NewPerson
) -> None:
    waiting = await new_person("user", "pending")
    for action in ("disable", "enable"):
        reply = await admin.client.post(f"/api/users/{waiting.id}/{action}")
        assert reply.status_code == 404


async def test_admins_cannot_disable_each_other_at_the_same_moment(
    services: Services, new_person: NewPerson
) -> None:
    for _ in range(5):
        first, second = await new_person("admin"), await new_person("admin")
        replies = await asyncio.gather(
            first.client.post(f"/api/users/{second.id}/disable"),
            second.client.post(f"/api/users/{first.id}/disable"),
        )
        assert sorted(reply.status_code for reply in replies) == [204, 401]
        async with services.engine.connect() as connection:
            active = await connection.scalar(
                text("SELECT count(*) FROM users WHERE id IN (:a, :b) AND state = 'active'"),
                {"a": first.id, "b": second.id},
            )
        assert active == 1


async def test_an_admin_cannot_disable_their_own_account(admin: Person) -> None:
    reply = await admin.client.post(f"/api/users/{admin.id}/disable")
    assert (reply.status_code, reply.json()) == (409, {"detail": "cannot_disable_yourself"})


async def test_space_limits(admin: Person, new_person: NewPerson) -> None:
    person = await new_person("user")
    path = f"/api/users/{person.id}/space-limit"
    normal = (await person.client.get("/api/account")).json()["limitBytes"]
    for limit, shown, status in ((5, 5, 413), (0, 0, 413), (None, normal, 201)):
        assert (await admin.client.put(path, json={"limitBytes": limit})).status_code == 204
        assert (await person.client.get("/api/account")).json()["limitBytes"] == shown
        reply = await person.client.post("/api/uploads", json={"size": 10})
        assert reply.status_code == status
    for wrong in (-1, "5", 1.5, 1024**5 + 1):
        assert (await admin.client.put(path, json={"limitBytes": wrong})).status_code == 422
    for other in (admin.id, uuid4()):
        reply = await admin.client.put(f"/api/users/{other}/space-limit", json={"limitBytes": 1})
        assert reply.status_code == 404


@pytest.mark.usefixtures("restore_settings")
async def test_settings(services: Services, admin: Person, new_person: NewPerson) -> None:
    person = await new_person("user")
    body = {"openSignUp": False, "userLimitBytes": 1000, "totalLimitBytes": 5000}
    for _ in range(2):
        assert (await admin.client.put("/api/settings", json=body)).status_code == 204
    assert (await admin.client.get("/api/settings")).json() == body
    assert (await person.client.get("/api/account")).json()["limitBytes"] == 1000
    async with services.engine.connect() as connection:
        rows = await connection.execute(
            text("SELECT action, details FROM audit_log WHERE actor_id = :id ORDER BY id"),
            {"id": admin.id},
        )
        # The second request changed nothing, so it left no entries.
        assert [tuple(row) for row in rows] == [
            ("settings.sign_up_changed", {"mode": "invite only"}),
            ("settings.user_limit_changed", {"size": 1000}),
            ("settings.total_limit_changed", {"size": 5000}),
        ]
    for wrong in ({**body, "openSignUp": "no"}, {**body, "userLimitBytes": -1}, {}):
        assert (await admin.client.put("/api/settings", json=wrong)).status_code == 422


async def test_the_overview_counts_real_data(admin: Person, new_person: NewPerson) -> None:
    before = (await admin.client.get("/api/overview")).json()
    person = await new_person("user")
    await new_person("user", "disabled")
    await new_person("user", "pending")
    upload = await upload_file(person)
    await start_upload(person)
    await person.client.get(f"/api/files/{upload.file_id}/chunks/0")
    after = (await admin.client.get("/api/overview")).json()
    changes = {key: after[key] - before[key] for key in after if after[key] != before[key]}
    assert changes == {
        "activeUsers": 1,
        "waitingUsers": 1,
        "disabledUsers": 1,
        "files": 1,
        "usedBytes": 2 * (10 + 16),
        "uploads": 1,
        "downloads": 1,
    }


async def test_the_audit_log_can_be_read_in_pages(admin: Person) -> None:
    for _ in range(101):
        assert (await admin.client.post("/api/invites")).status_code == 201
    first = (await admin.client.get("/api/audit")).json()
    assert len(first) == 100
    assert (first[0]["actorId"], first[0]["actorUsername"]) == (str(admin.id), admin.username)
    second = (await admin.client.get(f"/api/audit?before={first[-1]['id']}")).json()
    assert second[0]["id"] < first[-1]["id"]
    # Used and waiting invites are listed, but never their tokens.
    [invite] = [
        i
        for i in (await admin.client.get("/api/invites")).json()
        if i["id"] == first[0]["targetId"]
    ]
    assert (invite["used"], invite["usedBy"], invite["role"]) == (False, None, "user")
    assert "token" not in invite
    UUID(invite["id"])


async def test_the_audit_log_of_one_user(admin: Person, new_person: NewPerson) -> None:
    person, other = await new_person("user"), await new_person("user")
    upload = await upload_file(person)
    await upload_file(other)
    assert (await admin.client.post(f"/api/users/{person.id}/disable")).status_code == 204
    found = (await admin.client.get(f"/api/audit?user={person.id}")).json()
    assert [entry["action"] for entry in found] == ["user.disabled", "file.uploaded"]
    assert found[1]["targetId"] == str(upload.file_id)
    older = await admin.client.get(f"/api/audit?user={person.id}&before={found[0]['id']}")
    assert [entry["action"] for entry in older.json()] == ["file.uploaded"]
    assert (await admin.client.get("/api/audit?user=x")).status_code == 422


async def test_the_command_for_the_first_admin_explains_its_code(
    services: Services, capsys: pytest.CaptureFixture[str]
) -> None:
    assert await invite_admin() == 0
    lines = capsys.readouterr().out.splitlines()
    assert "The code expires, the account does not." in lines
    async with services.engine.connect() as connection:
        role = await connection.scalar(
            text("SELECT role FROM invites WHERE token_hash = :hash"),
            {"hash": hash_token(lines[-1])},
        )
    assert role == "admin"
