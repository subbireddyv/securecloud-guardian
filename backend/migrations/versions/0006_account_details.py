"""Names, email addresses and phone numbers, and a login record for each way to log in."""

from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Each name has a login record of its own. With one record for all, the first reply of
    # the login would show which user ID belongs to an email address.
    op.execute("""
        CREATE TABLE login_names (
            name text PRIMARY KEY,
            kind text NOT NULL,
            user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
            opaque_record text NOT NULL,
            encrypted_share1 bytea NOT NULL,
            UNIQUE (user_id, kind),
            CHECK (CASE kind
                WHEN 'username' THEN name ~ '^[a-z0-9._-]{3,32}$'
                WHEN 'email' THEN name ~ '^[^@[:space:]]+@[^@[:space:]]+$'
                    AND length(name) <= 254
                WHEN 'phone' THEN name ~ '^[+][1-9][0-9]{7,14}$'
                ELSE false END)
        )
    """)
    op.execute("""
        INSERT INTO login_names (name, kind, user_id, opaque_record, encrypted_share1)
        SELECT username, 'username', id, opaque_record, encrypted_share1 FROM users
    """)
    op.execute("ALTER TABLE users DROP COLUMN opaque_record, DROP COLUMN encrypted_share1")
    # Accounts from before this version have no row here until their owner adds the details.
    op.execute("""
        CREATE TABLE user_details (
            user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
            first_name text NOT NULL CHECK (length(first_name) BETWEEN 1 AND 60),
            last_name text NOT NULL CHECK (length(last_name) BETWEEN 1 AND 60)
        )
    """)
    # A deleted user ID can never be used again. Only a keyed hash of it stays.
    op.execute("""
        CREATE TABLE deleted_usernames (
            name_hash bytea PRIMARY KEY CHECK (length(name_hash) = 32)
        )
    """)
    # The files of a deleted account wait without an owner until every node has removed them.
    op.execute("""
        ALTER TABLE files ALTER COLUMN owner_id DROP NOT NULL,
            ADD CONSTRAINT files_owner_check CHECK (owner_id IS NOT NULL OR state = 'deleting')
    """)
    op.execute("""
        ALTER TABLE activity_warnings
            DROP CONSTRAINT activity_warnings_closed_by_fkey,
            ADD FOREIGN KEY (closed_by) REFERENCES users ON DELETE SET NULL
    """)

    op.execute("""
        GRANT SELECT, INSERT, DELETE, UPDATE (opaque_record, encrypted_share1)
        ON login_names TO guardian_app
    """)
    op.execute("""
        GRANT SELECT, INSERT, UPDATE (first_name, last_name) ON user_details TO guardian_app
    """)
    op.execute("GRANT SELECT, INSERT ON deleted_usernames TO guardian_app")
    # The backend itself must not change the owner of a file. This function can only take the
    # owner away, and only together with everything that is known about the file.
    op.execute("""
        CREATE FUNCTION abandon_files(former_owner uuid) RETURNS SETOF uuid
        LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
            UPDATE public.files SET state = 'deleting', owner_id = NULL,
                encrypted_details = NULL, file_hash = NULL
            WHERE owner_id = former_owner RETURNING id
        $$
    """)
    op.execute("REVOKE ALL ON FUNCTION abandon_files FROM PUBLIC")
    op.execute("GRANT EXECUTE ON FUNCTION abandon_files TO guardian_app")


def downgrade() -> None:
    op.execute("""
        ALTER TABLE activity_warnings
            DROP CONSTRAINT activity_warnings_closed_by_fkey,
            ADD FOREIGN KEY (closed_by) REFERENCES users
    """)
    op.execute("DROP FUNCTION abandon_files")
    op.execute("DELETE FROM files WHERE owner_id IS NULL")
    op.execute("""
        ALTER TABLE files DROP CONSTRAINT files_owner_check, ALTER COLUMN owner_id SET NOT NULL
    """)
    op.execute("ALTER TABLE users ADD COLUMN opaque_record text, ADD COLUMN encrypted_share1 bytea")
    op.execute("""
        UPDATE users u SET opaque_record = l.opaque_record, encrypted_share1 = l.encrypted_share1
        FROM login_names l WHERE l.user_id = u.id AND l.kind = 'username'
    """)
    op.execute("""
        ALTER TABLE users ALTER COLUMN opaque_record SET NOT NULL,
            ALTER COLUMN encrypted_share1 SET NOT NULL
    """)
    op.execute("GRANT UPDATE (opaque_record, encrypted_share1) ON users TO guardian_app")
    op.execute("DROP TABLE deleted_usernames, user_details, login_names")
