import hashlib
import os
from itertools import combinations

import pytest

from app.pieces import NotEnoughPiecesError, rebuild_chunk, split_chunk

TAG_BYTES = 16
CHUNK = os.urandom(100_003)

ALL_CHOICES_OF_THREE = list(combinations(range(5), 3))


def changed(data: bytes) -> bytes:
    return data[:-1] + bytes([data[-1] ^ 1])


@pytest.mark.parametrize("kept", ALL_CHOICES_OF_THREE)
def test_any_three_pieces_rebuild_the_chunk(kept: tuple[int, ...]) -> None:
    pieces = split_chunk(CHUNK)
    found = {i: pieces[i].data for i in kept}
    assert rebuild_chunk(found, [p.sha256 for p in pieces]) == CHUNK


@pytest.mark.parametrize("size", [TAG_BYTES, TAG_BYTES + 1, 4 * 1024 * 1024 + TAG_BYTES])
def test_smallest_and_largest_chunks(size: int) -> None:
    chunk = os.urandom(size)
    pieces = split_chunk(chunk)
    assert len(pieces) == 5
    found = {i: pieces[i].data for i in (1, 3, 4)}
    assert rebuild_chunk(found, [p.sha256 for p in pieces]) == chunk


def test_each_hash_covers_the_whole_piece() -> None:
    for piece in split_chunk(CHUNK):
        assert piece.sha256 == hashlib.sha256(piece.data).digest()


@pytest.mark.parametrize("bad", list(combinations(range(5), 2)))
def test_bad_pieces_are_ignored(bad: tuple[int, ...]) -> None:
    pieces = split_chunk(CHUNK)
    found = {i: changed(p.data) if i in bad else p.data for i, p in enumerate(pieces)}
    assert rebuild_chunk(found, [p.sha256 for p in pieces]) == CHUNK


def test_a_changed_header_makes_a_piece_bad() -> None:
    pieces = split_chunk(CHUNK)
    found = {i: p.data for i, p in enumerate(pieces)}
    found[0] = changed(found[0][:1]) + found[0][1:]
    assert rebuild_chunk(found, [p.sha256 for p in pieces]) == CHUNK


def test_pieces_in_the_wrong_position_are_ignored() -> None:
    pieces = split_chunk(CHUNK)
    found = {i: p.data for i, p in enumerate(pieces)}
    found[0], found[1] = found[1], found[0]
    assert rebuild_chunk(found, [p.sha256 for p in pieces]) == CHUNK


@pytest.mark.parametrize("good", [0, 1, 2])
def test_fewer_than_three_good_pieces_fails_clearly(good: int) -> None:
    pieces = split_chunk(CHUNK)
    found = {i: p.data if i < good else changed(p.data) for i, p in enumerate(pieces)}
    with pytest.raises(NotEnoughPiecesError, match=f"Only {good} good pieces"):
        rebuild_chunk(found, [p.sha256 for p in pieces])


def test_missing_pieces_fail_clearly() -> None:
    pieces = split_chunk(CHUNK)
    with pytest.raises(NotEnoughPiecesError, match="Only 2 good pieces"):
        rebuild_chunk({0: pieces[0].data, 4: pieces[4].data}, [p.sha256 for p in pieces])


def test_pieces_of_another_chunk_are_not_used() -> None:
    other = split_chunk(os.urandom(len(CHUNK)))
    with pytest.raises(NotEnoughPiecesError, match="Only 0 good pieces"):
        rebuild_chunk(
            {i: p.data for i, p in enumerate(other)}, [p.sha256 for p in split_chunk(CHUNK)]
        )


def test_an_empty_chunk_is_refused() -> None:
    with pytest.raises(ValueError, match="never empty"):
        split_chunk(b"")
