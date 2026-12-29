"""Checks what the backend's own database role may do, against the real database."""

from collections.abc import Iterator

import pytest
from sqlalchemy import Connection, create_engine, text
from sqlalchemy.exc import ProgrammingError

from app.config import Settings


@pytest.fixture
def connection() -> Iterator[Connection]:
    engine = create_engine(Settings().database_url("guardian_app", "app_password"))
    with engine.connect() as connection:
        yield connection
        # The log cannot be cleaned up by this role, so test entries are never committed.
        connection.rollback()
    engine.dispose()


def test_uses_the_limited_role(connection: Connection) -> None:
    row = connection.execute(
        text(
            "SELECT rolname, rolsuper, rolcreatedb, rolcreaterole FROM pg_roles "
            "WHERE rolname = current_user"
        )
    ).one()
    assert tuple(row) == ("guardian_app", False, False, False)


def test_can_add_and_read_audit_entries(connection: Connection) -> None:
    connection.execute(text("INSERT INTO audit_log (action) VALUES ('test.entry')"))
    count = connection.scalar(text("SELECT count(*) FROM audit_log WHERE action = 'test.entry'"))
    assert count == 1


@pytest.mark.parametrize(
    "statement",
    [
        "UPDATE audit_log SET action = 'changed'",
        "DELETE FROM audit_log",
        "TRUNCATE audit_log",
        "DROP TABLE audit_log",
        "ALTER TABLE audit_log ADD COLUMN extra text",
        "INSERT INTO audit_log (action, occurred_at) VALUES ('test.entry', '2020-01-01')",
        "CREATE TABLE extra (id int)",
        "CREATE TEMP TABLE extra (id int)",
        "SET ROLE guardian_owner",
        "UPDATE users SET username = 'changed'",
        "UPDATE users SET role = 'admin'",
        "UPDATE users SET public_key = ''",
        "UPDATE invites SET role = 'admin'",
        "UPDATE sessions SET expires_at = now()",
        "UPDATE files SET owner_id = NULL",
        "UPDATE file_keys SET wrapped_key = ''",
        "UPDATE chunks SET sha256 = ''",
        "UPDATE pieces SET sha256 = ''",
        "UPDATE uploads SET expires_at = now()",
        "UPDATE users SET created_at = now()",
        "UPDATE login_names SET name = 'changed'",
        "UPDATE login_names SET user_id = NULL",
        "UPDATE deleted_usernames SET name_hash = ''",
        "DELETE FROM deleted_usernames",
        "INSERT INTO app_settings DEFAULT VALUES",
        "DELETE FROM app_settings",
        "INSERT INTO activity_warnings (score) VALUES (1)",
        "UPDATE activity_warnings SET score = 0",
        "UPDATE activity_warnings SET found_by = 'rule'",
        "UPDATE activity_warnings SET reason = 'changed'",
        "DELETE FROM activity_warnings",
        "UPDATE activity_service SET checked_until = now()",
    ],
)
def test_other_changes_are_refused(connection: Connection, statement: str) -> None:
    with pytest.raises(ProgrammingError, match="permission denied|must be owner"):
        connection.execute(text(statement))
