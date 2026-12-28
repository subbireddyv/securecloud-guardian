import asyncio
from uuid import uuid4

import httpx
import pytest

from app.nodes import MAX_PIECE_BYTES, Nodes


def read_from_node(body: bytes) -> bytes | None:
    async def run() -> bytes | None:
        transport = httpx.MockTransport(lambda _: httpx.Response(200, content=body))
        async with httpx.AsyncClient(transport=transport) as client:
            return await Nodes(client, {"node1": "token"}).read(0, uuid4(), 0)

    return asyncio.run(run())


@pytest.mark.parametrize("extra", [0, 1])
def test_a_node_cannot_send_more_than_one_piece(extra: int) -> None:
    body = bytes(MAX_PIECE_BYTES + extra)
    assert read_from_node(body) == (None if extra else body)


def test_a_piece_is_sent_with_its_exact_length() -> None:
    received: list[httpx.Request] = []

    def reply(request: httpx.Request) -> httpx.Response:
        received.append(request)
        return httpx.Response(204)

    async def run() -> bool:
        async with httpx.AsyncClient(transport=httpx.MockTransport(reply)) as client:
            return await Nodes(client, {"node1": "token"}).save(0, uuid4(), 0, b"piece")

    assert asyncio.run(run())
    assert received[0].headers["Content-Length"] == "5"
    assert received[0].headers["Authorization"] == "Bearer token"
    assert "Transfer-Encoding" not in received[0].headers
