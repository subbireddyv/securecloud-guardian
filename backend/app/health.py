import asyncio
import logging
from collections.abc import Awaitable, Callable, Mapping
from typing import Literal

import httpx
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.config import NODE_NAMES

logger = logging.getLogger(__name__)

NODES_NEEDED_TO_READ = 3

Check = Callable[[], Awaitable[None]]


class Readiness(BaseModel):
    status: Literal["ok", "degraded", "down"]
    services: dict[str, Literal["up", "down"]]


def database_check(engine: AsyncEngine) -> Check:
    async def check() -> None:
        async with engine.connect() as connection:
            await connection.execute(text("SELECT 1"))

    return check


def http_check(client: httpx.AsyncClient, url: str, token: str | None = None) -> Check:
    headers = {"Authorization": f"Bearer {token}"} if token else {}

    async def check() -> None:
        (await client.get(url, headers=headers)).raise_for_status()

    return check


async def _is_up(name: str, check: Check, timeout_seconds: float) -> bool:
    try:
        async with asyncio.timeout(timeout_seconds):
            await check()
    except Exception as error:
        # Only the error type is logged. The message can hold connection details.
        logger.warning("Health check failed: service=%s error=%s", name, type(error).__name__)
        return False
    return True


async def readiness(checks: Mapping[str, Check], timeout_seconds: float) -> Readiness:
    results = await asyncio.gather(
        *(_is_up(name, check, timeout_seconds) for name, check in checks.items())
    )
    up = dict(zip(checks, results, strict=True))
    nodes_up = sum(up[name] for name in NODE_NAMES)

    status: Literal["ok", "degraded", "down"]
    if not (up["database"] and up["auth"]) or nodes_up < NODES_NEEDED_TO_READ:
        status = "down"
    elif nodes_up < len(NODE_NAMES):
        status = "degraded"
    else:
        status = "ok"
    return Readiness(
        status=status,
        services={name: "up" if is_up else "down" for name, is_up in up.items()},
    )
