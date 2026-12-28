"""The database as this service sees it: a view of the audit log, its warnings and its clock."""

from dataclasses import dataclass, replace
from pathlib import Path
from uuid import UUID

import numpy as np
import psycopg

from app.decide import FoundBy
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


@dataclass(frozen=True)
class SavedWarning:
    id: int
    window: int
    score: int
    found_by: FoundBy


def last_warning(connection: psycopg.Connection, user: UUID) -> SavedWarning | None:
    row = connection.execute(
        """
        SELECT id, floor(extract(epoch FROM window_end) / %s)::bigint - 1, score, found_by
        FROM activity_warnings WHERE user_id = %s ORDER BY window_end DESC LIMIT 1
        """,
        [BIN_SECONDS, user],
    ).fetchone()
    return SavedWarning(*row) if row else None


def is_still_open(connection: psycopg.Connection, warning: SavedWarning) -> bool:
    """Locks the warning, so no admin can close it before it is changed."""
    row = connection.execute(
        "SELECT state = 'open' FROM activity_warnings WHERE id = %s FOR UPDATE", [warning.id]
    ).fetchone()
    return row is not None and bool(row[0])


def save_warning(
    connection: psycopg.Connection,
    user: UUID,
    window: int,
    score: int,
    found_by: FoundBy,
    reason: str,
) -> SavedWarning:
    row = connection.execute(
        """
        INSERT INTO activity_warnings (user_id, window_end, score, found_by, reason)
        VALUES (%s, to_timestamp(%s), %s, %s, %s) RETURNING id
        """,
        [user, (window + 1) * BIN_SECONDS, score, found_by, reason],
    ).fetchone()
    assert row is not None  # noqa: S101
    return SavedWarning(row[0], window, score, found_by)


def raise_warning(
    connection: psycopg.Connection,
    warning: SavedWarning,
    window: int,
    score: int,
    found_by: FoundBy,
    reason: str,
) -> SavedWarning:
    """The same event became clearly worse, so its warning changes and there is no second one."""
    connection.execute(
        """
        UPDATE activity_warnings
        SET window_end = to_timestamp(%s), score = %s, found_by = %s, reason = %s
        WHERE id = %s
        """,
        [(window + 1) * BIN_SECONDS, score, found_by, reason, warning.id],
    )
    return SavedWarning(warning.id, window, score, found_by)


def mark_both(connection: psycopg.Connection, warning: SavedWarning) -> SavedWarning:
    connection.execute("UPDATE activity_warnings SET found_by = 'both' WHERE id = %s", [warning.id])
    return replace(warning, found_by="both")
