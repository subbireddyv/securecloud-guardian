from collections.abc import Mapping
from dataclasses import dataclass, field

import httpx

from app.errors import ApiError


class OpaqueRefusedError(Exception):
    """The message was not valid, or the password was wrong."""


@dataclass(frozen=True)
class LoginStart:
    response: str
    state: str = field(repr=False)


class OpaqueClient:
    """Calls the auth service. The OPAQUE secret never leaves that service."""

    def __init__(self, client: httpx.AsyncClient, url: str) -> None:
        self._client = client
        self._url = url

    async def _post(self, path: str, body: Mapping[str, str | None]) -> dict[str, str]:
        try:
            reply = await self._client.post(f"{self._url}{path}", json=body)
        except httpx.HTTPError:
            raise ApiError(503, "login_unavailable") from None
        if reply.status_code == httpx.codes.BAD_REQUEST:
            raise OpaqueRefusedError
        reply.raise_for_status()
        result: dict[str, str] = reply.json()
        return result

    async def register(self, username: str, registration_request: str) -> str:
        body = {"username": username, "registrationRequest": registration_request}
        return (await self._post("/registration", body))["registrationResponse"]

    async def start_login(self, username: str, record: str | None, request: str) -> LoginStart:
        """Without a record, the reply looks like one for a real user."""
        reply = await self._post(
            "/login/start",
            {"username": username, "registrationRecord": record, "startLoginRequest": request},
        )
        return LoginStart(response=reply["loginResponse"], state=reply["serverLoginState"])

    async def finish_login(self, state: str, request: str) -> None:
        body = {"serverLoginState": state, "finishLoginRequest": request}
        await self._post("/login/finish", body)
