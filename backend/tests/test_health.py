import time
from collections.abc import Mapping

import anyio
import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.config import NODE_NAMES
from app.health import Check, http_check
from app.main import health_router

SECRET_DETAIL = "password=hunter2 host=10.0.0.5"


async def passes() -> None:
    return None


async def fails() -> None:
    raise ConnectionError(SECRET_DETAIL)


async def hangs() -> None:
    await anyio.sleep(30)


def client_with(broken: Mapping[str, Check], timeout_seconds: float = 1.0) -> TestClient:
    checks: dict[str, Check] = dict.fromkeys(("database", "auth", *NODE_NAMES), passes)
    app = FastAPI()
    app.include_router(health_router({**checks, **broken}, timeout_seconds))
    return TestClient(app)


def test_live_does_not_depend_on_other_services() -> None:
    broken = dict.fromkeys(("database", "auth", *NODE_NAMES), fails)
    assert client_with(broken).get("/api/health/live").status_code == 200


def test_ok_when_everything_is_up() -> None:
    response = client_with({}).get("/api/health/ready")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"
    assert set(response.json()["services"]) == {"database", "auth", *NODE_NAMES}


@pytest.mark.parametrize("nodes_down", [1, 2])
def test_degraded_when_files_can_still_be_read(nodes_down: int) -> None:
    response = client_with(dict.fromkeys(NODE_NAMES[:nodes_down], fails)).get("/api/health/ready")
    assert response.status_code == 200
    assert response.json()["status"] == "degraded"
    assert response.json()["services"]["node1"] == "down"


@pytest.mark.parametrize("broken", [("database",), ("auth",), NODE_NAMES[:3]])
def test_down_when_the_app_cannot_work(broken: tuple[str, ...]) -> None:
    response = client_with(dict.fromkeys(broken, fails)).get("/api/health/ready")
    assert response.status_code == 503
    assert response.json()["status"] == "down"


def test_a_hanging_node_does_not_block_the_reply() -> None:
    client = client_with({"node1": hangs, "node2": hangs}, timeout_seconds=0.2)
    started = time.monotonic()
    response = client.get("/api/health/ready")
    assert time.monotonic() - started < 2
    assert response.json()["status"] == "degraded"


def test_error_details_are_not_sent_or_logged(caplog: pytest.LogCaptureFixture) -> None:
    response = client_with({"database": fails}).get("/api/health/ready")
    assert SECRET_DETAIL not in response.text
    assert SECRET_DETAIL not in caplog.text
    assert "service=database" in caplog.text


@pytest.mark.parametrize("token", ["right", "wrong"])
def test_http_check_sends_the_token_and_rejects_error_replies(token: str) -> None:
    def reply(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200 if request.headers["Authorization"] == "Bearer right" else 401)

    async def run() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(reply)) as client:
            await http_check(client, "http://node1/health", token)()

    if token == "right":
        anyio.run(run)
    else:
        with pytest.raises(httpx.HTTPStatusError):
            anyio.run(run)
