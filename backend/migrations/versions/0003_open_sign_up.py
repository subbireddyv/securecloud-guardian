"""Open sign-up, one role for people with files, space limits and known keys."""

from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for table in ("users", "invites"):
        op.execute(f"ALTER TABLE {table} DROP CONSTRAINT {table}_role_check")
        op.execute(f"UPDATE {table} SET role = 'user' WHERE role <> 'admin'")  # noqa: S608
        op.execute(f"ALTER TABLE {table} ADD CHECK (role IN ('admin', 'user'))")

    # Without a limit of their own, users get the one from app_settings.
    op.execute("""
        ALTER TABLE users
            ADD COLUMN storage_limit bigint CHECK (storage_limit >= 0),
            ADD COLUMN known_keys bytea,
            ADD COLUMN known_keys_version integer NOT NULL DEFAULT 0
    """)
    op.execute("ALTER TABLE invites ADD COLUMN created_at timestamptz NOT NULL DEFAULT now()")
    op.execute("""
        CREATE TABLE app_settings (
            only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
            open_sign_up boolean NOT NULL DEFAULT true,
            user_storage_limit bigint NOT NULL DEFAULT 2147483648 CHECK (user_storage_limit >= 0),
            total_storage_limit bigint NOT NULL DEFAULT 21474836480
                CHECK (total_storage_limit >= 0)
        )
    """)
    op.execute("INSERT INTO app_settings DEFAULT VALUES")
    op.execute("CREATE INDEX ON audit_log (occurred_at)")

    op.execute("""
        GRANT UPDATE (storage_limit, known_keys, known_keys_version) ON users TO guardian_app
    """)
    op.execute("""
        GRANT SELECT, UPDATE (open_sign_up, user_storage_limit, total_storage_limit)
        ON app_settings TO guardian_app
    """)


def downgrade() -> None:
    op.execute("DROP INDEX audit_log_occurred_at_idx")
    op.execute("DROP TABLE app_settings")
    op.execute("ALTER TABLE invites DROP COLUMN created_at")
    op.execute("""
        ALTER TABLE users
            DROP COLUMN storage_limit, DROP COLUMN known_keys, DROP COLUMN known_keys_version
    """)
    for table in ("users", "invites"):
        op.execute(f"ALTER TABLE {table} DROP CONSTRAINT {table}_role_check")
        op.execute(f"UPDATE {table} SET role = 'sender' WHERE role = 'user'")  # noqa: S608
        op.execute(f"ALTER TABLE {table} ADD CHECK (role IN ('admin', 'sender', 'receiver'))")
