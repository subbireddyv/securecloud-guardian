import os
import threading
from collections.abc import Iterator
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.main import MAX_PIECE_BYTES
from app.pieces import PieceStore
from tests.test_health import make_client

FILE = "00112233-4455-6677-8899-aabbccddeeff"
OTHER = "00112233-4455-6677-8899-aabbccddee00"


@pytest.fixture
def client(tmp_path: Path) -> TestClient:
    return make_client(tmp_path)


def test_a_saved_piece_can_be_read_back_and_replaced(client: TestClient) -> None:
    for data in (b"first", b"second version"):
        assert client.put(f"/pieces/{FILE}/0", content=data).status_code == 204
        assert client.get(f"/pieces/{FILE}/0").content == data


def test_the_largest_piece_fits_and_one_more_byte_does_not(client: TestClient) -> None:
    assert client.put(f"/pieces/{FILE}/127", content=bytes(MAX_PIECE_BYTES)).status_code == 204
    response = client.put(f"/pieces/{FILE}/1", content=bytes(MAX_PIECE_BYTES + 1))
    assert response.status_code == 413
    assert client.get(f"/pieces/{FILE}/1").status_code == 404


def test_empty_pieces_and_unknown_lengths_are_refused(client: TestClient) -> None:
    def parts() -> Iterator[bytes]:
        yield b"abc"

    assert client.put(f"/pieces/{FILE}/0", content=b"").status_code == 413
    assert client.put(f"/pieces/{FILE}/0", content=parts()).status_code == 411


def test_a_shorter_body_than_announced_is_not_saved(client: TestClient) -> None:
    response = client.put(f"/pieces/{FILE}/0", content=b"abc", headers={"Content-Length": "10"})
    assert response.status_code == 400
    assert client.get(f"/pieces/{FILE}/0").status_code == 404


@pytest.mark.parametrize(
    "path",
    [
        "not-an-id/0",
        f"{FILE}/-1",
        f"{FILE}/128",
        f"{FILE}/x",
        "..%2F..%2Ftoken/0",
        f"{FILE}/..%2F0",
    ],
)
def test_bad_ids_are_refused(client: TestClient, path: str) -> None:
    assert client.put(f"/pieces/{path}", content=b"abc").status_code in (404, 422)
    assert client.get(f"/pieces/{path}").status_code in (404, 422)


def test_deleting_removes_only_that_file_and_can_be_repeated(client: TestClient) -> None:
    for file_id in (FILE, OTHER):
        for chunk in range(3):
            client.put(f"/pieces/{file_id}/{chunk}", content=b"abc")
    for _ in range(2):
        assert client.delete(f"/pieces/{FILE}").status_code == 204
    assert client.get(f"/pieces/{FILE}/0").status_code == 404
    assert client.get(f"/pieces/{OTHER}/2").status_code == 200


def test_every_route_needs_the_token(client: TestClient) -> None:
    client.put(f"/pieces/{FILE}/0", content=b"abc")
    client.headers["Authorization"] = "Bearer wrong"
    assert client.put(f"/pieces/{FILE}/0", content=b"changed").status_code == 401
    assert client.get(f"/pieces/{FILE}/0").status_code == 401
    assert client.delete(f"/pieces/{FILE}").status_code == 401


def test_nothing_is_saved_when_the_disk_is_almost_full(tmp_path: Path) -> None:
    client = make_client(tmp_path, min_free_bytes=2**62)
    assert client.put(f"/pieces/{FILE}/0", content=b"abc").status_code == 507


@pytest.mark.parametrize("failing_step", ["fsync", "replace"])
def test_a_crash_while_saving_keeps_the_old_piece(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, failing_step: str
) -> None:
    store, file_id = PieceStore(tmp_path), uuid4()
    store.prepare()
    store.save(file_id, 0, b"old")

    def crash(*_: object) -> None:
        raise OSError("power cut")

    with monkeypatch.context() as patch:
        patch.setattr(os, failing_step, crash)
        with pytest.raises(OSError, match="power cut"):
            store.save(file_id, 0, b"new")
    assert store.read(file_id, 0) == b"old"
    assert list((tmp_path / "incoming").iterdir()) == []


def test_the_data_is_on_disk_before_it_gets_its_final_name(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    steps: list[str] = []
    real_fsync, real_replace = os.fsync, os.replace

    def fsync(descriptor: int) -> None:
        steps.append("fsync")
        real_fsync(descriptor)

    def replace(source: Path, target: Path) -> None:
        steps.append("move")
        real_replace(source, target)

    monkeypatch.setattr(os, "fsync", fsync)
    monkeypatch.setattr(os, "replace", replace)
    store = PieceStore(tmp_path)
    store.prepare()
    store.save(uuid4(), 0, b"data")
    assert steps == ["fsync", "move", "fsync", "fsync"]


def test_leftovers_from_a_crash_are_removed_at_start(tmp_path: Path) -> None:
    store, file_id = PieceStore(tmp_path), uuid4()
    store.prepare()
    store.save(file_id, 0, b"complete")
    (tmp_path / "incoming" / "half").write_bytes(b"ha")
    store.prepare()
    assert list((tmp_path / "incoming").iterdir()) == []
    assert store.read(file_id, 0) == b"complete"


def test_readers_never_see_a_mix_of_two_versions(tmp_path: Path) -> None:
    store, file_id = PieceStore(tmp_path), uuid4()
    store.prepare()
    versions = {bytes([n]) * 200_000 for n in range(2)}
    store.save(file_id, 0, next(iter(versions)))
    done = threading.Event()

    def write() -> None:
        for _ in range(20):
            for version in versions:
                store.save(file_id, 0, version)
        done.set()

    writer = threading.Thread(target=write)
    writer.start()
    while not done.is_set():
        assert store.read(file_id, 0) in versions
    writer.join()
