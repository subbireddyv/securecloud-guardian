"""Healthy if a check worked in the last three minutes."""

import sys
import time
from pathlib import Path

ALIVE_FILE = Path("/tmp/alive")  # noqa: S108
MOST_SECONDS = 180


def is_healthy() -> bool:
    return ALIVE_FILE.exists() and time.time() - ALIVE_FILE.stat().st_mtime < MOST_SECONDS


if __name__ == "__main__":
    sys.exit(0 if is_healthy() else 1)
