"""Activity warnings: what the service may read, and where it saves its warnings."""

from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Only these columns leave the audit log. A failed login belongs to the account that
    # somebody tried to open. Entries without a known account are not in here.
    op.execute("""
        CREATE VIEW activity_events WITH (security_barrier) AS
        SELECT u.id AS user_id, l.occurred_at,
            CASE l.action
                WHEN 'login.succeeded' THEN 'login'
                WHEN 'login.failed' THEN 'failed_login'
                WHEN 'file.uploaded' THEN 'upload'
                WHEN 'file.download_started' THEN 'download'
                WHEN 'file.shared' THEN 'share'
                ELSE 'removal'
            END AS action,
            CASE WHEN l.action IN ('file.uploaded', 'file.download_started')
                THEN (l.details->>'size')::bigint ELSE 0 END AS size
        FROM audit_log l
        JOIN users u ON u.id =
            CASE l.action WHEN 'login.failed' THEN l.target_id ELSE l.actor_id END
        WHERE l.action IN ('login.succeeded', 'login.failed', 'file.uploaded',
            'file.download_started', 'file.shared', 'file.share_removed', 'file.deleted')
    """)
    # The same rule as MIN_ACTIVE_DAYS and MIN_ACTIONS in activity/app/features.py. A test
    # of the service compares the two.
    op.execute("""
        CREATE VIEW activity_history AS
        SELECT u.id AS user_id,
            count(DISTINCT floor(
                extract(epoch FROM now() - interval '1 day' - e.occurred_at) / 86400
            )) >= 7 AND count(e.occurred_at) >= 20 AS enough
        FROM users u
        LEFT JOIN activity_events e ON e.user_id = u.id
            AND e.occurred_at >= now() - interval '28 days'
            AND e.occurred_at < now() - interval '1 day'
        GROUP BY u.id
    """)
    op.execute("""
        CREATE TABLE activity_warnings (
            id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
            window_end timestamptz NOT NULL,
            created_at timestamptz NOT NULL DEFAULT now(),
            score smallint NOT NULL CHECK (score BETWEEN 0 AND 100),
            reason text NOT NULL CHECK (length(reason) <= 300),
            state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'fine', 'handled')),
            closed_by uuid REFERENCES users,
            closed_at timestamptz,
            CHECK ((state = 'open') = (closed_at IS NULL)),
            UNIQUE (user_id, window_end)
        )
    """)
    op.execute("""
        CREATE TABLE activity_service (
            only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
            checked_until timestamptz NOT NULL DEFAULT now(),
            checked_at timestamptz
        )
    """)
    op.execute("INSERT INTO activity_service DEFAULT VALUES")

    op.execute("GRANT SELECT ON activity_events, activity_history TO guardian_activity")
    op.execute("""
        GRANT SELECT (user_id, window_end, score), INSERT (user_id, window_end, score, reason)
        ON activity_warnings TO guardian_activity
    """)
    op.execute("""
        GRANT SELECT (checked_until), UPDATE (checked_until, checked_at)
        ON activity_service TO guardian_activity
    """)
    op.execute("GRANT SELECT ON activity_history, activity_service TO guardian_app")
    op.execute("""
        GRANT SELECT, UPDATE (state, closed_by, closed_at) ON activity_warnings TO guardian_app
    """)


def downgrade() -> None:
    op.execute("DROP TABLE activity_service, activity_warnings")
    op.execute("DROP VIEW activity_history, activity_events")
