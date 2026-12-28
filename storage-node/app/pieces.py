import os
import shutil
import tempfile
from pathlib import Path
from uuid import UUID


class PieceStore:
    def __init__(self, data_dir: Path) -> None:
        self._pieces = data_dir / "pieces"
        self._incoming = data_dir / "incoming"

    def prepare(self) -> None:
        """Remove what a crash left behind. Incomplete pieces exist only in this folder."""
        shutil.rmtree(self._incoming, ignore_errors=True)
        self._incoming.mkdir(parents=True)
        self._pieces.mkdir(exist_ok=True)

    def save(self, file_id: UUID, chunk: int, data: bytes) -> None:
        with tempfile.NamedTemporaryFile(dir=self._incoming, delete=False) as temporary:
            try:
                temporary.write(data)
                temporary.flush()
                os.fsync(temporary.fileno())
                folder = self._pieces / str(file_id)
                folder.mkdir(exist_ok=True)
                os.replace(temporary.name, folder / str(chunk))
            except BaseException:
                Path(temporary.name).unlink(missing_ok=True)
                raise
        # Without this, a power cut could undo the move after the caller was told "saved".
        _sync_folder(folder)
        _sync_folder(self._pieces)

    def read(self, file_id: UUID, chunk: int) -> bytes | None:
        try:
            return (self._pieces / str(file_id) / str(chunk)).read_bytes()
        except FileNotFoundError:
            return None

    def delete_file(self, file_id: UUID) -> None:
        folder = self._pieces / str(file_id)
        if folder.exists():
            shutil.rmtree(folder)
            _sync_folder(self._pieces)


def _sync_folder(folder: Path) -> None:
    descriptor = os.open(folder, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)
