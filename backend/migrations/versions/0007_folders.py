"""The encrypted folder of a file, for its owner only."""

from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Files without a folder, and all older files, have no value here.
    op.execute("""
        ALTER TABLE files ADD COLUMN encrypted_folder bytea
            CHECK (length(encrypted_folder) BETWEEN 285 AND 4125)
    """)
    op.execute("GRANT UPDATE (encrypted_folder) ON files TO guardian_app")
    op.execute("""
        CREATE OR REPLACE FUNCTION abandon_files(former_owner uuid) RETURNS SETOF uuid
        LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
            UPDATE public.files SET state = 'deleting', owner_id = NULL,
                encrypted_details = NULL, file_hash = NULL, encrypted_folder = NULL
            WHERE owner_id = former_owner RETURNING id
        $$
    """)


def downgrade() -> None:
    op.execute("""
        CREATE OR REPLACE FUNCTION abandon_files(former_owner uuid) RETURNS SETOF uuid
        LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
            UPDATE public.files SET state = 'deleting', owner_id = NULL,
                encrypted_details = NULL, file_hash = NULL
            WHERE owner_id = former_owner RETURNING id
        $$
    """)
    op.execute("ALTER TABLE files DROP COLUMN encrypted_folder")
