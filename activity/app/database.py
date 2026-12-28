"""The database as this service sees it: a view of the audit log, its warnings and its clock."""

from dataclasses import dataclass
from pathlib import Path
from uuid import UUID

import numpy as np
import psycopg

from app.features import ACTIONS, BIN_SECONDS, BYTE_COLUMN, COLUMNS, Matrix

PASSWORD_FILE = Path("/secrets/activity_password")
# An entry has the time at which its transaction began. This is long enough for it to be saved.
WAIT_SECONDS = 60


def connect(host: str = "db") -> psycopg.Connection:
    return psycopg.connect(
        host=host,
        dbname="guardian",
        user="guardian_activity",
        password=PASSWORD_FILE.read_text(encoding="ascii").strip(),
        connect_timeout=5,
        options="-c statement_timeout=60000",
    )


@dataclass(frozen=True)
class Progress:
    """Window numbers since 1970. All windows before `checked` were looked at."""

    checked: int
    finished: int


def lock_progress(connection: psycopg.Connection) -> Progress:
    row = connection.execute(
        """
        SELECT floor(extract(epoch FROM checked_until) / %(bin)s)::bigint,
            floor((extract(epoch FROM now()) - %(wait)s) / %(bin)s)::bigint
        FROM activity_service FOR UPDATE
        """,
        {"bin": BIN_SECONDS, "wait": WAIT_SECONDS},
    ).fetchone()
    assert row is not None  # noqa: S101
    return Progress(*row)


def save_progress(connection: psycopg.Connection, finished: int) -> None:
    connection.execute(
        "UPDATE activity_service SET checked_at = now(), checked_until = to_timestamp(%s)",
        [finished * BIN_SECONDS],
    )


def active_users(connection: psycopg.Connection, first: int, end: int) -> list[UUID]:
    rows = connection.execute(
        """
        SELECT DISTINCT user_id FROM activity_events
        WHERE occurred_at >= to_timestamp(%s) AND occurred_at < to_timestamp(%s)
        """,
        [first * BIN_SECONDS, end * BIN_SECONDS],
    )
    return [user_id for (user_id,) in rows]


def read_activity(connection: psycopg.Connection, user: UUID, first: int, end: int) -> Matrix:
    """One row for each window from `first` up to, but not including, `end`."""
    matrix = np.zeros((end - first, len(COLUMNS)))
    rows = connection.execute(
        """
        SELECT floor(extract(epoch FROM occurred_at) / %(bin)s)::bigint, action,
            count(*), coalesce(sum(size), 0)::float8
        FROM activity_events
        WHERE user_id = %(user)s AND occurred_at >= to_timestamp(%(first)s)
            AND occurred_at < to_timestamp(%(end)s)
        GROUP BY 1, 2
        """,
        {
            "bin": BIN_SECONDS,
            "user": user,
            "first": first * BIN_SECONDS,
            "end": end * BIN_SECONDS,
        },
    )
    for window, action, count, size in rows:
        matrix[window - first, ACTIONS.index(action)] = count
        if action in BYTE_COLUMN:
            matrix[window - first, BYTE_COLUMN[action]] = size
    return matrix


def last_warning(connection: psycopg.Connection, user: UUID) -> tuple[int, float] | None:
    row = connection.execute(
        """
        SELECT floor(extract(epoch FROM window_end) / %s)::bigint - 1, score::float8
        FROM activity_warnings WHERE user_id = %s ORDER BY window_end DESC LIMIT 1
        """,
        [BIN_SECONDS, user],
    ).fetchone()
    return (row[0], row[1]) if row else None


def save_warning(
    connection: psycopg.Connection, user: UUID, window: int, score: float, reason: str
) -> None:
    connection.execute(
        """
        INSERT INTO activity_warnings (user_id, window_end, score, reason)
        VALUES (%s, to_timestamp(%s), %s, %s)
        """,
        [user, (window + 1) * BIN_SECONDS, int(score), reason],
    )
