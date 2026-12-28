import hmac
import shutil
import tempfile
from pathlib import Path
from typing import Annotated
from uuid import UUID

from fastapi import Depends, FastAPI, HTTPException, Request, Response, status
from fastapi import Path as PathParameter
from fastapi.concurrency import run_in_threadpool
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.config import Settings
from app.pieces import PieceStore

# A full encrypted chunk of 4 MiB + 16 bytes gives pieces of this size, header included.
MAX_PIECE_BYTES = 1_398_188
MAX_CHUNKS = 128

ChunkNumber = Annotated[int, PathParameter(ge=0, lt=MAX_CHUNKS)]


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


async def read_piece_body(request: Request) -> bytes:
    """Read the body, but never more than the announced and allowed size."""
    try:
        announced = int(request.headers["Content-Length"])
    except KeyError, ValueError:
        raise HTTPException(status.HTTP_411_LENGTH_REQUIRED, "length_required") from None
    if not 0 < announced <= MAX_PIECE_BYTES:
        raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, "wrong_piece_size")
    body = bytearray()
    async for part in request.stream():
        body += part
        if len(body) > announced:
            break
    if len(body) != announced:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "incomplete_piece")
    return bytes(body)


def create_app(settings: Settings) -> FastAPI:
    token = settings.read_token().encode()
    bearer = HTTPBearer(auto_error=False)
    store = PieceStore(settings.data_dir)
    store.prepare()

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

    @app.put("/pieces/{file_id}/{chunk}", status_code=status.HTTP_204_NO_CONTENT)
    async def save_piece(file_id: UUID, chunk: ChunkNumber, request: Request) -> None:
        data = await read_piece_body(request)
        if shutil.disk_usage(settings.data_dir).free < settings.min_free_bytes:
            raise HTTPException(status.HTTP_507_INSUFFICIENT_STORAGE, "storage_full")
        await run_in_threadpool(store.save, file_id, chunk, data)

    @app.get("/pieces/{file_id}/{chunk}")
    def read_piece(file_id: UUID, chunk: ChunkNumber) -> Response:
        data = store.read(file_id, chunk)
        if data is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "piece_not_found")
        return Response(data, media_type="application/octet-stream")

    @app.delete("/pieces/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
    def delete_pieces(file_id: UUID) -> None:
        store.delete_file(file_id)

    return app
