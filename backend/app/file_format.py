"""The parts of the file format in docs/design.md that the server can check."""

import hashlib
from collections.abc import Sequence
from uuid import UUID

CHUNK_BYTES = 4 * 1024 * 1024
TAG_BYTES = 16
MAX_UPLOAD_BYTES = 400 * 1024 * 1024
# Files from before the upload limit was lowered can still be read.
MAX_FILE_BYTES = 512 * 1024 * 1024
DETAILS_BLOCK = 256
MAX_DETAILS_BYTES = 4096 + TAG_BYTES


def chunk_count(size: int) -> int:
    return max(1, -(-size // CHUNK_BYTES))


def encrypted_chunk_size(size: int, number: int) -> int:
    return min(CHUNK_BYTES, size - number * CHUNK_BYTES) + TAG_BYTES


def encrypted_size(size: int) -> int:
    return size + chunk_count(size) * TAG_BYTES


def file_hash(file_id: UUID, encrypted_details: bytes, chunk_hashes: Sequence[bytes]) -> bytes:
    return hashlib.sha256(
        b"scg/v1/file-hash"
        + file_id.bytes
        + hashlib.sha256(encrypted_details).digest()
        + len(chunk_hashes).to_bytes(4, "big")
        + b"".join(chunk_hashes)
    ).digest()
