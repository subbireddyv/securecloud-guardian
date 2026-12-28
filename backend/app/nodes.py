import asyncio
import logging
from collections.abc import AsyncIterator, Mapping, Sequence
from uuid import UUID

import httpx

logger = logging.getLogger(__name__)


# The largest encrypted chunk split into three pieces, with the header of each piece.
MAX_PIECE_BYTES = 1_398_188


class ReplyTooLargeError(Exception):
    pass


# httpx keeps requests and replies in memory until the next garbage collection. Pieces are
# streamed, so that those objects never hold them.
async def _send(data: bytes) -> AsyncIterator[bytes]:
    yield data


async def _receive(reply: httpx.Response) -> bytes:
    parts: list[bytes] = []
    size = 0
    async for part in reply.aiter_bytes():
        size += len(part)
        if size > MAX_PIECE_BYTES:
            raise ReplyTooLargeError
        parts.append(part)
    return b"".join(parts)


class Nodes:
    """The five storage nodes. A node's position is also the position of its pieces."""

    def __init__(self, client: httpx.AsyncClient, tokens: Mapping[str, str]) -> None:
        self._client = client
        self._names = list(tokens)
        self._headers = [{"Authorization": f"Bearer {token}"} for token in tokens.values()]

    def __len__(self) -> int:
        return len(self._names)

    async def _call(
        self, method: str, node: int, path: str, data: bytes | None = None
    ) -> bytes | None:
        """Returns the body of the reply, or None if the node failed."""
        name = self._names[node]
        headers = self._headers[node]
        if data is not None:
            headers = {**headers, "Content-Length": str(len(data))}
        try:
            async with self._client.stream(
                method,
                f"http://{name}:8000/pieces/{path}",
                headers=headers,
                content=None if data is None else _send(data),
            ) as reply:
                if reply.is_success:
                    return await _receive(reply)
                logger.warning("Node call failed: node=%s status=%s", name, reply.status_code)
        except (httpx.HTTPError, ReplyTooLargeError) as error:
            logger.warning("Node call failed: node=%s error=%s", name, type(error).__name__)
        return None

    async def save(self, node: int, file_id: UUID, number: int, data: bytes) -> bool:
        return await self._call("PUT", node, f"{file_id}/{number}", data) is not None

    async def save_all(self, file_id: UUID, number: int, pieces: Sequence[bytes]) -> list[bool]:
        return await asyncio.gather(
            *(self.save(node, file_id, number, data) for node, data in enumerate(pieces))
        )

    async def read(self, node: int, file_id: UUID, number: int) -> bytes | None:
        return await self._call("GET", node, f"{file_id}/{number}")

    async def delete_file(self, file_id: UUID) -> bool:
        """Returns True only if every node has confirmed."""
        replies = await asyncio.gather(
            *(self._call("DELETE", node, str(file_id)) for node in range(len(self)))
        )
        return all(reply is not None for reply in replies)
