import numpy as np

from app.features import ACTIONS, BINS_PER_DAY, COLUMNS, Matrix

DAYS = 28
# The window that the tests measure: day 28, 10:00 UTC.
NOW = DAYS * BINS_PER_DAY + 60


def user_with_a_past(downloads: int = 3, size: float = 1024**2) -> Matrix:
    """Logs in and downloads the same number of files every day at 10:00 UTC."""
    matrix = np.zeros(((DAYS + 1) * BINS_PER_DAY, len(COLUMNS)))
    for day in range(DAYS):
        add(matrix, day * BINS_PER_DAY + 60, "login", 1)
        add(matrix, day * BINS_PER_DAY + 60, "download", downloads, size)
    return matrix


def add(matrix: Matrix, row: int, action: str, count: int, size: float = 0) -> None:
    matrix[row, ACTIONS.index(action)] += count
    if action in ("upload", "download"):
        matrix[row, COLUMNS.index(f"{action}ed_bytes")] += count * size
