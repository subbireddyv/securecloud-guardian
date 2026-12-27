import hmac
import shutil
import tempfile
from pathlib import Path
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.config import Settings


def storage_problem(data_dir: Path, min_free_bytes: int) -> str | None:
    try:
        with tempfile.TemporaryFile(dir=data_dir) as probe:
            probe.write(b"probe")
            probe.flush()
        free_bytes = shutil.disk_usage(data_dir).free
    except OSError:
        return "storage is not writable"
    if free_bytes < min_free_bytes:
        return "storage is almost full"
    return None


def create_app(settings: Settings) -> FastAPI:
    token = settings.read_token().encode()
    bearer = HTTPBearer(auto_error=False)

    def require_token(
        credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    ) -> None:
        if credentials is None or not hmac.compare_digest(credentials.credentials.encode(), token):
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid node token")

    app = FastAPI(
        title="Storage node",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        dependencies=[Depends(require_token)],
    )

    @app.get("/health")
    def health(response: Response) -> dict[str, str]:
        problem = storage_problem(settings.data_dir, settings.min_free_bytes)
        if problem is not None:
            response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
            return {"status": "down", "reason": problem}
        return {"status": "ok"}

    return app
