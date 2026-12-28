"""Runs inside a storage node and overwrites every piece with zeros of the same length."""

from pathlib import Path

pieces = [path for path in Path("/data").rglob("*") if path.is_file()]
assert pieces, "this node has no pieces"
for piece in pieces:
    piece.write_bytes(bytes(piece.stat().st_size))
