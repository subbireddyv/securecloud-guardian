import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

TOKEN = "test-token"


def make_client(tmp_path: Path, **overrides: object) -> TestClient:
    token_file = tmp_path / "token"
    token_file.write_text(TOKEN)
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    values: dict[str, object] = {
        "data_dir": data_dir,
        "token_file": token_file,
        "min_free_bytes": 0,
        **overrides,
    }
    client = TestClient(create_app(Settings.model_validate(values)))
    client.headers["Authorization"] = f"Bearer {TOKEN}"
    return client


def test_healthy_when_storage_is_writable(tmp_path: Path) -> None:
    response = make_client(tmp_path).get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_health_check_leaves_no_files_behind(tmp_path: Path) -> None:
    make_client(tmp_path).get("/health")
    assert [p for p in (tmp_path / "data").rglob("*") if p.is_file()] == []


def test_down_when_storage_is_not_writable(tmp_path: Path) -> None:
    client = make_client(tmp_path)
    shutil.rmtree(tmp_path / "data")
    response = client.get("/health")
    assert response.status_code == 503
    assert response.json()["reason"] == "storage is not writable"


def test_down_when_storage_is_almost_full(tmp_path: Path) -> None:
    response = make_client(tmp_path, min_free_bytes=2**62).get("/health")
    assert response.status_code == 503
    assert response.json()["reason"] == "storage is almost full"


@pytest.mark.parametrize("header", [None, "Bearer wrong", "Basic abc"])
def test_rejects_requests_without_the_token(tmp_path: Path, header: str | None) -> None:
    client = make_client(tmp_path)
    del client.headers["Authorization"]
    headers = {"Authorization": header} if header else {}
    assert client.get("/health", headers=headers).status_code == 401


def test_does_not_start_with_an_empty_token(tmp_path: Path) -> None:
    empty = tmp_path / "empty"
    empty.touch()
    with pytest.raises(ValueError, match="empty"):
        make_client(tmp_path, token_file=empty)
