"""Remembers if a person saved the recovery code or skipped it."""

from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Every account from before this version had to type parts of its code, so it was saved.
    op.execute("ALTER TABLE users ADD COLUMN recovery_code_saved boolean NOT NULL DEFAULT true")
    op.execute("ALTER TABLE users ALTER COLUMN recovery_code_saved SET DEFAULT false")
    op.execute("GRANT UPDATE (recovery_code_saved) ON users TO guardian_app")


def downgrade() -> None:
    op.execute("ALTER TABLE users DROP COLUMN recovery_code_saved")
