import asyncio
from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager, suppress

import httpx
from fastapi import APIRouter, Depends, FastAPI, Request, Response, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app import (
    routes_accounts,
    routes_admin,
    routes_details,
    routes_files,
    routes_passwords,
    routes_signup,
    routes_warnings,
)
from app.access import RequestLimits, check_origin, forbid_caching, limited
from app.cleanup import clean_up_forever
from app.config import NODE_NAMES, Settings
from app.errors import ApiError
from app.health import Check, Readiness, database_check, http_check, readiness
from app.services import Services, open_services


def health_router(checks: Mapping[str, Check], timeout_seconds: float) -> APIRouter:
    router = APIRouter(prefix="/api/health")

    @router.get("/live")
    async def live() -> dict[str, str]:
        return {"status": "ok"}

    @router.get("/ready")
    async def ready(response: Response) -> Readiness:
        result = await readiness(checks, timeout_seconds)
        if result.status == "down":
            response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return result

    return router


def _health_checks(
    settings: Settings, services: Services, client: httpx.AsyncClient
) -> dict[str, Check]:
    checks = {
        "database": database_check(services.engine),
        "auth": http_check(client, f"{settings.auth_url}/health"),
    }
    for name in NODE_NAMES:
        token = settings.read_secret(f"{name}_token")
        checks[name] = http_check(client, f"http://{name}:8000/health", token)
    return checks


async def _refuse(_: Request, error: Exception) -> JSONResponse:
    assert isinstance(error, ApiError)  # noqa: S101
    return JSONResponse({"detail": error.code}, error.status_code)


async def _refuse_bad_request(_: Request, __: Exception) -> JSONResponse:
    # The default reply repeats the input, which can hold a proof or a share.
    return JSONResponse({"detail": "bad_request"}, status.HTTP_422_UNPROCESSABLE_CONTENT)


def create_app(settings: Settings) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        timeout = settings.check_timeout_seconds
        async with (
            open_services(settings) as services,
            httpx.AsyncClient(timeout=timeout, trust_env=False) as client,
        ):
            app.state.services = services
            app.include_router(health_router(_health_checks(settings, services, client), timeout))
            cleanup = asyncio.create_task(clean_up_forever(services))
            try:
                yield
            finally:
                cleanup.cancel()
                with suppress(asyncio.CancelledError):
                    await cleanup

    app = FastAPI(
        title="SecureCloud Guardian",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        lifespan=lifespan,
        dependencies=[
            Depends(limited("general")),
            Depends(check_origin),
            Depends(forbid_caching),
        ],
    )
    app.state.limits = RequestLimits(settings)
    app.add_exception_handler(ApiError, _refuse)
    app.add_exception_handler(RequestValidationError, _refuse_bad_request)
    for module in (
        routes_accounts,
        routes_admin,
        routes_details,
        routes_files,
        routes_passwords,
        routes_signup,
        routes_warnings,
    ):
        app.include_router(module.router)
    return app
