"""Create the audit log."""

from alembic import op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE audit_log (
            id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            occurred_at timestamptz NOT NULL DEFAULT now(),
            actor_id uuid,
            action text NOT NULL,
            target_id uuid,
            details jsonb NOT NULL DEFAULT '{}'
        )
    """)
    # The backend cannot choose the id or the time, so it cannot backdate an entry.
    op.execute("""
        GRANT SELECT, INSERT (actor_id, action, target_id, details)
        ON audit_log TO guardian_app
    """)


def downgrade() -> None:
    op.execute("DROP TABLE audit_log")
