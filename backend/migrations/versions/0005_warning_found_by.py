"""Activity warnings say what found them, and one event stays one warning."""

from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Until now, only the model found warnings.
    op.execute("""
        ALTER TABLE activity_warnings ADD COLUMN found_by text NOT NULL DEFAULT 'model'
            CHECK (found_by IN ('rule', 'model', 'both'))
    """)
    op.execute("ALTER TABLE activity_warnings ALTER COLUMN found_by DROP DEFAULT")
    op.execute("""
        GRANT SELECT (id, state, found_by), INSERT (found_by),
            UPDATE (window_end, score, found_by, reason)
        ON activity_warnings TO guardian_activity
    """)
    # The service raises an open warning if the event becomes worse. What an admin has
    # closed must stay as the admin saw it.
    op.execute("""
        CREATE FUNCTION refuse_change_of_closed_warning() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'a closed warning cannot change'
                USING ERRCODE = 'insufficient_privilege';
        END $$
    """)
    op.execute("""
        CREATE TRIGGER closed_warnings_stay
        BEFORE UPDATE OF window_end, score, found_by, reason ON activity_warnings
        FOR EACH ROW WHEN (OLD.state <> 'open')
        EXECUTE FUNCTION refuse_change_of_closed_warning()
    """)


def downgrade() -> None:
    op.execute("DROP TRIGGER closed_warnings_stay ON activity_warnings")
    op.execute("DROP FUNCTION refuse_change_of_closed_warning()")
    op.execute("""
        REVOKE SELECT (id, state), UPDATE (window_end, score, reason)
        ON activity_warnings FROM guardian_activity
    """)
    op.execute("ALTER TABLE activity_warnings DROP COLUMN found_by")
