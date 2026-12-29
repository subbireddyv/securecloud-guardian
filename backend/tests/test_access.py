"""Who may call which route. A new route fails here until it is added to a table."""

from collections.abc import Iterator
from typing import Any
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI

from app.access import RequestLimits, Role
from app.config import Settings
from tests.conftest import NewPerson, send_chunk, share, start_upload, upload_file

pytestmark = pytest.mark.anyio

PUBLIC = {
    "GET /api/health/live",
    "GET /api/health/ready",
    "GET /api/signup",
    "POST /api/signup/start",
    "POST /api/signup/finish",
    "POST /api/signup/activate",
    "POST /api/login/start",
    "POST /api/login/finish",
    "POST /api/recovery/start",
    "POST /api/recovery/password",
    "POST /api/recovery/finish",
}
EVERYONE: set[Role] = {"admin", "user"}
PROTECTED: dict[str, set[Role]] = {
    "POST /api/logout": EVERYONE,
    "GET /api/account": EVERYONE,
    "PUT /api/account/name": EVERYONE,
    "POST /api/account/contact/start": EVERYONE,
    "POST /api/account/contact/finish": EVERYONE,
    "POST /api/account/delete": EVERYONE,
    "POST /api/password/start": EVERYONE,
    "POST /api/password/finish": EVERYONE,
    "POST /api/account/recovery-code/start": EVERYONE,
    "POST /api/account/recovery-code/finish": EVERYONE,
    "GET /api/known-keys": {"user"},
    "PUT /api/known-keys": {"user"},
    "GET /api/overview": {"admin"},
    "GET /api/settings": {"admin"},
    "PUT /api/settings": {"admin"},
    "GET /api/invites": {"admin"},
    "POST /api/invites": {"admin"},
    "POST /api/invites/admin": {"admin"},
    "DELETE /api/invites/{invite_id}": {"admin"},
    "GET /api/users": {"admin"},
    "POST /api/users/{user_id}/disable": {"admin"},
    "POST /api/users/{user_id}/enable": {"admin"},
    "PUT /api/users/{user_id}/space-limit": {"admin"},
    "GET /api/audit": {"admin"},
    "GET /api/warnings": {"admin"},
    "POST /api/warnings/{warning_id}/close": {"admin"},
    "GET /api/receivers/{username}": {"user"},
    "POST /api/uploads": {"user"},
    "PUT /api/uploads/{upload_id}/chunks/{number}": {"user"},
    "DELETE /api/uploads/{upload_id}": {"user"},
    "POST /api/uploads/{upload_id}/finish": {"user"},
    "GET /api/files": {"user"},
    "GET /api/files/{file_id}/chunks/{number}": {"user"},
    "DELETE /api/files/{file_id}": {"user"},
    "GET /api/files/{file_id}/shares": {"user"},
    "POST /api/files/{file_id}/shares": {"user"},
    "DELETE /api/files/{file_id}/shares/{receiver_id}": {"user"},
}
CHANGING = [route for route in [*PUBLIC, *PROTECTED] if not route.startswith("GET")]


async def call(client: httpx.AsyncClient, route: str, **options: Any) -> httpx.Response:
    method, path = route.split(" ")
    parts = {"number": "0", "username": "somebody", "warning_id": "1"}
    ids = dict.fromkeys(
        ("user_id", "invite_id", "upload_id", "file_id", "receiver_id"), str(uuid4())
    )
    return await client.request(method, path.format(**parts, **ids), json={}, **options)


async def test_every_route_is_in_a_table(app: FastAPI) -> None:
    paths = app.openapi()["paths"]
    found = {f"{method.upper()} {path}" for path, methods in paths.items() for method in methods}
    assert found == PUBLIC | set(PROTECTED)


@pytest.mark.parametrize("route", PROTECTED)
async def test_no_login(anyone: httpx.AsyncClient, route: str) -> None:
    for cookie in (None, "not-a-session"):
        if cookie:
            anyone.cookies.set("session", cookie)
        reply = await call(anyone, route)
        assert (reply.status_code, reply.json()) == (401, {"detail": "login_required"})


@pytest.mark.parametrize("route", PROTECTED)
async def test_disabled_and_pending_users(new_person: NewPerson, route: str) -> None:
    for state in ("disabled", "pending"):
        for role in EVERYONE:
            person = await new_person(role, state)
            assert (await call(person.client, route)).status_code == 401


@pytest.mark.parametrize("route", [r for r, roles in PROTECTED.items() if roles != EVERYONE])
async def test_roles(new_person: NewPerson, route: str) -> None:
    for role in EVERYONE:
        reply = await call((await new_person(role)).client, route)
        if role in PROTECTED[route]:
            assert reply.status_code not in (401, 403)
        else:
            assert (reply.status_code, reply.json()) == (403, {"detail": "not_allowed"})


@pytest.mark.parametrize("route", CHANGING)
@pytest.mark.parametrize("origin", ["http://localhost:8080", "https://localhost:8090", "null", ""])
async def test_changes_from_another_origin(new_person: NewPerson, route: str, origin: str) -> None:
    roles = PROTECTED.get(route, {"user"})
    person = await new_person(next(iter(roles)))
    if origin:
        reply = await call(person.client, route, headers={"Origin": origin})
    else:
        del person.client.headers["Origin"]
        reply = await call(person.client, route)
    assert (reply.status_code, reply.json()) == (403, {"detail": "wrong_origin"})


async def test_another_users_file(new_person: NewPerson) -> None:
    owner, other, receiver = [await new_person("user") for _ in range(3)]
    ready = await upload_file(owner)
    open_upload = await start_upload(owner)
    file = f"/api/files/{ready.file_id}"
    upload = f"/api/uploads/{open_upload.upload_id}"

    assert (await share(other, ready, receiver)).status_code == 404
    assert (await send_chunk(other, open_upload)).status_code == 404
    assert (await other.client.delete(upload)).status_code == 404
    finish = await other.client.post(f"{upload}/finish", json=open_upload.finish_body())
    assert finish.status_code == 404
    for person in (other, receiver):
        assert (await person.client.get(f"{file}/chunks/0")).status_code == 404
        assert (await person.client.get("/api/files")).json() == []
    assert (await other.client.get(f"{file}/shares")).status_code == 404
    assert (await other.client.delete(file)).status_code == 404
    assert (await owner.client.get(f"{file}/chunks/0")).content == ready.chunks[0]


async def test_a_receiver_cannot_change_a_shared_file(new_person: NewPerson) -> None:
    owner, second, third = [await new_person("user") for _ in range(3)]
    upload = await upload_file(owner)
    assert (await share(owner, upload, second)).status_code == 204
    file = f"/api/files/{upload.file_id}"
    assert (await second.client.get(f"{file}/chunks/0")).status_code == 200
    # Every user may share, so only the ownership check can stop these.
    assert (await share(second, upload, third)).status_code == 404
    assert (await second.client.get(f"{file}/shares")).status_code == 404
    assert (await second.client.delete(f"{file}/shares/{second.id}")).status_code == 404
    assert (await second.client.delete(file)).status_code == 404


@pytest.fixture
def low_limits(app: FastAPI) -> Iterator[None]:
    normal = app.state.limits
    app.state.limits = RequestLimits(Settings(login_limit="2/minute", general_limit="5/minute"))
    yield
    app.state.limits = normal


@pytest.mark.usefixtures("low_limits")
async def test_request_limits(anyone: httpx.AsyncClient) -> None:
    async def status(route: str, address: str) -> int:
        return (await call(anyone, route, headers={"X-Real-IP": address})).status_code

    login = [await status("POST /api/login/start", "10.0.0.1") for _ in range(3)]
    assert login == [422, 422, 429]
    assert await status("POST /api/login/start", "10.0.0.2") == 422
    others = [await status("GET /api/health/live", "10.0.0.1") for _ in range(3)]
    assert others == [200, 200, 429]


async def test_replies_are_never_cached(new_person: NewPerson) -> None:
    person = await new_person("user")
    upload = await upload_file(person)
    for path in ("/api/files", f"/api/files/{upload.file_id}/chunks/0"):
        assert (await person.client.get(path)).headers["Cache-Control"] == "no-store"


async def test_a_bad_request_does_not_repeat_the_input(anyone: httpx.AsyncClient) -> None:
    body = {"loginName": "alice", "recoveryProof": "secret-value"}
    reply = await anyone.post("/api/recovery/start", json=body)
    assert (reply.status_code, reply.json()) == (422, {"detail": "bad_request"})
