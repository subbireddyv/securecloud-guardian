"""Checks that run before a route: origin, request limits, session and role."""

import hashlib
import hmac
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Annotated, Literal
from uuid import UUID

from fastapi import Depends, Request, Response
from limits import RateLimitItem, parse
from limits.aio.storage import MemoryStorage
from limits.aio.strategies import MovingWindowRateLimiter
from sqlalchemy import text

from app.config import Settings
from app.errors import ApiError
from app.services import Services

SESSION_COOKIE = "session"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}

Role = Literal["admin", "sender", "receiver"]


@dataclass(frozen=True)
class User:
    id: UUID
    username: str
    role: Role


def hash_token(token: str) -> bytes:
    return hashlib.sha256(token.encode()).digest()


def get_services(request: Request) -> Services:
    services: Services = request.app.state.services
    return services


ServicesDep = Annotated[Services, Depends(get_services)]


def client_address(request: Request) -> str:
    # Only nginx can reach this service from outside, and it always overwrites this header.
    fallback = request.client.host if request.client else "unknown"
    return request.headers.get("X-Real-IP", fallback)


class RequestLimits:
    def __init__(self, settings: Settings) -> None:
        self._limiter = MovingWindowRateLimiter(MemoryStorage())
        self._limits: dict[str, RateLimitItem] = {
            "login": parse(settings.login_limit),
            "signup": parse(settings.signup_limit),
            "recovery": parse(settings.recovery_limit),
            "upload": parse(settings.upload_limit),
            "general": parse(settings.general_limit),
        }

    async def check(self, group: str, address: str) -> None:
        if not await self._limiter.hit(self._limits[group], group, address):
            raise ApiError(429, "too_many_requests")


def limited(group: str) -> Callable[[Request], Awaitable[None]]:
    async def check(request: Request) -> None:
        limits: RequestLimits = request.app.state.limits
        await limits.check(group, client_address(request))

    return check


async def check_origin(request: Request, services: ServicesDep) -> None:
    if request.method in SAFE_METHODS:
        return
    origin = request.headers.get("Origin", "")
    if not hmac.compare_digest(origin.encode(), services.settings.allowed_origin.encode()):
        raise ApiError(403, "wrong_origin")


async def forbid_caching(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


async def current_user(request: Request, services: ServicesDep) -> User:
    token = request.cookies.get(SESSION_COOKIE)
    if token:
        async with services.engine.connect() as connection:
            row = (
                await connection.execute(
                    text("""
                        SELECT u.id, u.username, u.role
                        FROM sessions s JOIN users u ON u.id = s.user_id
                        WHERE s.token_hash = :token AND s.expires_at > now()
                            AND u.state = 'active'
                    """),
                    {"token": hash_token(token)},
                )
            ).one_or_none()
        if row:
            return User(row.id, row.username, row.role)
    raise ApiError(401, "login_required")


CurrentUser = Annotated[User, Depends(current_user)]


def require(*roles: Role) -> Callable[[User], Awaitable[User]]:
    async def check(user: CurrentUser) -> User:
        if user.role not in roles:
            raise ApiError(403, "not_allowed")
        return user

    return check


Admin = Annotated[User, Depends(require("admin"))]
Sender = Annotated[User, Depends(require("sender"))]
FileUser = Annotated[User, Depends(require("sender", "receiver"))]
