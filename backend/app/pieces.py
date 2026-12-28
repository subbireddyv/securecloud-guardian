import hashlib
import hmac
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from pyeclib.ec_iface import ECDriver

PIECES = 5
PIECES_NEEDED = 3

_driver = ECDriver(k=PIECES_NEEDED, m=PIECES - PIECES_NEEDED, ec_type="liberasurecode_rs_vand")


class NotEnoughPiecesError(Exception):
    pass


@dataclass(frozen=True)
class Piece:
    data: bytes
    sha256: bytes


def split_chunk(encrypted_chunk: bytes) -> list[Piece]:
    if not encrypted_chunk:
        raise ValueError("An encrypted chunk is never empty")
    return [Piece(data, hashlib.sha256(data).digest()) for data in _driver.encode(encrypted_chunk)]


def rebuild_chunk(pieces: Mapping[int, bytes], hashes: Sequence[bytes]) -> bytes:
    """Rebuild a chunk from the pieces found, keyed by position. Bad pieces are ignored.

    The hashes must come from the database, never from the nodes.
    """
    if len(hashes) != PIECES:
        raise ValueError(f"Expected {PIECES} hashes")
    good = [
        pieces[position]
        for position, expected in enumerate(hashes)
        if position in pieces
        and hmac.compare_digest(hashlib.sha256(pieces[position]).digest(), expected)
    ]
    if len(good) < PIECES_NEEDED:
        raise NotEnoughPiecesError(f"Only {len(good)} good pieces, {PIECES_NEEDED} are needed")
    chunk: bytes = _driver.decode(good[:PIECES_NEEDED])
    return chunk
