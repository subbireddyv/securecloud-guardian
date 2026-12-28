"""Uses the real database with the service's own role. Nothing is ever committed."""

from collections.abc import Iterator

import numpy as np
import psycopg
import pytest
from psycopg.errors import InsufficientPrivilege, ObjectNotInPrerequisiteState

from app import database
from app.check import check_new_activity, check_user
from app.decide import QUIET_BINS
from app.features import BIN_SECONDS, BINS_NEEDED, measure
from app.model import load_model


@pytest.fixture
def connection() -> Iterator[psycopg.Connection]:
    with database.connect() as connection:
        yield connection
        connection.rollback()


def test_uses_the_limited_role(connection: psycopg.Connection) -> None:
    row = connection.execute(
        "SELECT rolname, rolsuper, rolcreatedb, rolcreaterole FROM pg_roles "
        "WHERE rolname = current_user"
    ).fetchone()
    assert row == ("guardian_activity", False, False, False)


def test_it_can_read_only_its_views_and_its_own_tables(connection: psycopg.Connection) -> None:
    rows = connection.execute("""
        SELECT table_name, string_agg(DISTINCT privilege_type, ',' ORDER BY privilege_type)
        FROM information_schema.column_privileges
        WHERE grantee = current_user GROUP BY table_name ORDER BY table_name
    """).fetchall()
    assert rows == [
        ("activity_events", "SELECT"),
        ("activity_history", "SELECT"),
        ("activity_service", "SELECT,UPDATE"),
        ("activity_warnings", "INSERT,SELECT,UPDATE"),
    ]
    columns = connection.execute("""
        SELECT column_name FROM information_schema.columns
        WHERE table_name = 'activity_events' ORDER BY ordinal_position
    """).fetchall()
    assert columns == [("user_id",), ("occurred_at",), ("action",), ("size",)]


@pytest.mark.parametrize(
    "statement",
    [
        "SELECT * FROM audit_log",
        "SELECT id FROM users",
        "SELECT id FROM files",
        "SELECT * FROM file_keys",
        "SELECT * FROM sessions",
        "SELECT * FROM invites",
        "SELECT * FROM app_settings",
        "INSERT INTO audit_log (action) VALUES ('test')",
        "UPDATE users SET state = 'disabled'",
        "DELETE FROM activity_events",
        "SELECT closed_by FROM activity_warnings",
        "UPDATE activity_warnings SET state = 'fine'",
        "DELETE FROM activity_warnings",
        "INSERT INTO activity_warnings (state) VALUES ('fine')",
        "CREATE TABLE extra (id int)",
        "CREATE TEMP TABLE extra (id int)",
        "SET ROLE guardian_app",
        "SET ROLE guardian_owner",
        "COPY (SELECT 1) TO PROGRAM 'true'",
    ],
)
def test_everything_else_is_refused(connection: psycopg.Connection, statement: str) -> None:
    with pytest.raises((InsufficientPrivilege, ObjectNotInPrerequisiteState)):
        connection.execute(statement.encode())


def test_the_page_and_the_service_agree_on_who_is_new(connection: psycopg.Connection) -> None:
    """The page uses a view in the database, and the service its own code."""
    rows = connection.execute("""
        SELECT user_id, enough, floor(extract(epoch FROM now()) / 600)::bigint
        FROM activity_history
        WHERE enough OR user_id IN (SELECT user_id FROM activity_events LIMIT 200)
    """).fetchall()
    assert any(enough for _, enough, _ in rows), "no user has a history"
    assert sum(not enough for _, enough, _ in rows) >= 2
    for user, enough, window in rows:
        matrix = database.read_activity(connection, user, window - BINS_NEEDED, window + 1)
        measured = measure(matrix, len(matrix) - 1, window - BINS_NEEDED)
        assert measured.enough == enough


def test_checking_the_same_windows_again_adds_nothing(connection: psycopg.Connection) -> None:
    model = load_model()
    with connection.transaction(force_rollback=True):
        check_new_activity(connection, model)
        finished = database.lock_progress(connection).finished
        connection.execute(
            "UPDATE activity_service SET checked_until = to_timestamp(%s)",
            [(finished - 143) * BIN_SECONDS],
        )
        assert check_new_activity(connection, model) == 0


def test_the_matrix_has_the_events_of_the_view(connection: psycopg.Connection) -> None:
    row = connection.execute("""
        SELECT user_id, floor(extract(epoch FROM min(occurred_at)) / 600)::bigint,
            floor(extract(epoch FROM max(occurred_at)) / 600)::bigint, count(*), sum(size)::float8
        FROM activity_events GROUP BY user_id ORDER BY count(*) DESC LIMIT 1
    """).fetchone()
    assert row is not None
    user, first, last, count, size = row
    matrix = database.read_activity(connection, user, first, last + 1)
    assert matrix[:, :6].sum() == count
    assert np.isclose(matrix[:, 6:].sum(), size)


def test_one_event_stays_one_warning(connection: psycopg.Connection) -> None:
    row = connection.execute("SELECT user_id FROM activity_events LIMIT 1").fetchone()
    assert row is not None
    user, window = row[0], 4_000_000
    count = "SELECT count(*) FROM activity_warnings WHERE user_id = %s"
    before = connection.execute(count, [user]).fetchone()
    first = database.save_warning(connection, user, window, 50, "rule", "first")
    assert database.last_warning(connection, user) == first
    assert database.is_still_open(connection, first)
    raised = database.raise_warning(connection, first, window + 1, 70, "both", "worse")
    assert database.last_warning(connection, user) == raised
    after = connection.execute(count, [user]).fetchone()
    assert before is not None
    assert after == (before[0] + 1,)
    assert (raised.id, raised.score, raised.found_by) == (first.id, 70, "both")


def test_a_worse_event_raises_its_warning(connection: psycopg.Connection) -> None:
    """Looks at real activity again, after making its warning lower than it should be."""
    model = load_model()
    check_new_activity(connection, model)
    row = connection.execute("""
        SELECT id, user_id, score, floor(extract(epoch FROM window_end) / 600)::bigint - 1
        FROM activity_warnings WHERE state = 'open' ORDER BY id LIMIT 1
    """).fetchone()
    assert row is not None, "no open warning"
    warning, user, score, window = row
    connection.execute(
        "UPDATE activity_warnings SET score = 10, found_by = 'model' WHERE id = %s", [warning]
    )
    assert check_user(connection, model, user, window - QUIET_BINS + 1, window + 1) >= 1
    last = database.last_warning(connection, user)
    assert last is not None
    assert (last.id, last.score, last.found_by) == (warning, score, "both")


def test_a_closed_warning_cannot_be_changed(connection: psycopg.Connection) -> None:
    row = connection.execute(
        "SELECT id FROM activity_warnings WHERE state <> 'open' LIMIT 1"
    ).fetchone()
    assert row is not None, "no closed warning"
    with pytest.raises(InsufficientPrivilege, match="closed warning"):
        connection.execute("UPDATE activity_warnings SET score = 1 WHERE id = %s", [row[0]])
