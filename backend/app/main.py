from collections.abc import Mapping

from fastapi import FastAPI, Response, status

from app.health import Check, Readiness, readiness


def create_app(checks: Mapping[str, Check], timeout_seconds: float) -> FastAPI:
    app = FastAPI(
        title="SecureCloud Guardian",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )

    @app.get("/api/health/live")
    async def live() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/api/health/ready")
    async def ready(response: Response) -> Readiness:
        result = await readiness(checks, timeout_seconds)
        if result.status == "down":
            response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return result

    return app
