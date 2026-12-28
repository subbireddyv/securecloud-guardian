"""Create the tables for accounts and files."""

from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE users (
            id uuid PRIMARY KEY,
            username text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9._-]{3,32}$'),
            role text NOT NULL CHECK (role IN ('admin', 'sender', 'receiver')),
            state text NOT NULL DEFAULT 'pending'
                CHECK (state IN ('pending', 'active', 'disabled')),
            created_at timestamptz NOT NULL DEFAULT now(),
            opaque_record text NOT NULL,
            public_key bytea NOT NULL CHECK (length(public_key) = 65),
            encrypted_private_key bytea NOT NULL,
            encrypted_share1 bytea NOT NULL,
            share2 bytea NOT NULL CHECK (length(share2) = 33),
            recovery_proof_hash bytea NOT NULL CHECK (length(recovery_proof_hash) = 32)
        )
    """)
    op.execute("""
        CREATE TABLE invites (
            token_hash bytea PRIMARY KEY,
            user_id uuid NOT NULL UNIQUE,
            role text NOT NULL CHECK (role IN ('admin', 'sender', 'receiver')),
            expires_at timestamptz NOT NULL,
            used_at timestamptz
        )
    """)
    op.execute("""
        CREATE TABLE sessions (
            token_hash bytea PRIMARY KEY,
            user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
            expires_at timestamptz NOT NULL
        )
    """)
    op.execute("CREATE INDEX ON sessions (user_id)")
    op.execute("""
        CREATE TABLE files (
            id uuid PRIMARY KEY,
            owner_id uuid NOT NULL REFERENCES users,
            state text NOT NULL DEFAULT 'uploading'
                CHECK (state IN ('uploading', 'ready', 'deleting')),
            size bigint NOT NULL,
            stored_size bigint NOT NULL,
            chunks integer NOT NULL,
            encrypted_details bytea,
            file_hash bytea CHECK (length(file_hash) = 32),
            created_at timestamptz NOT NULL DEFAULT now(),
            CHECK (state <> 'ready' OR (encrypted_details IS NOT NULL AND file_hash IS NOT NULL))
        )
    """)
    op.execute("CREATE INDEX ON files (owner_id)")
    op.execute("""
        CREATE TABLE uploads (
            id uuid PRIMARY KEY,
            file_id uuid NOT NULL UNIQUE REFERENCES files ON DELETE CASCADE,
            expires_at timestamptz NOT NULL,
            finished_at timestamptz
        )
    """)
    op.execute("""
        CREATE TABLE chunks (
            file_id uuid NOT NULL REFERENCES files ON DELETE CASCADE,
            number integer NOT NULL,
            sha256 bytea NOT NULL CHECK (length(sha256) = 32),
            PRIMARY KEY (file_id, number)
        )
    """)
    op.execute("""
        CREATE TABLE pieces (
            file_id uuid NOT NULL,
            number integer NOT NULL,
            node integer NOT NULL CHECK (node BETWEEN 0 AND 4),
            sha256 bytea NOT NULL CHECK (length(sha256) = 32),
            stored boolean NOT NULL,
            PRIMARY KEY (file_id, number, node),
            FOREIGN KEY (file_id, number) REFERENCES chunks ON DELETE CASCADE
        )
    """)
    op.execute("""
        CREATE TABLE file_keys (
            file_id uuid NOT NULL REFERENCES files ON DELETE CASCADE,
            sender_id uuid NOT NULL REFERENCES users,
            receiver_id uuid NOT NULL REFERENCES users,
            wrapped_key bytea NOT NULL CHECK (length(wrapped_key) = 113),
            created_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (file_id, receiver_id)
        )
    """)
    op.execute("CREATE INDEX ON file_keys (receiver_id)")

    # Username, role and public key are missing from UPDATE on purpose: they never change.
    op.execute("""
        GRANT SELECT, INSERT, DELETE,
            UPDATE (state, opaque_record, encrypted_share1, share2, recovery_proof_hash)
        ON users TO guardian_app
    """)
    op.execute("GRANT SELECT, INSERT, DELETE, UPDATE (used_at) ON invites TO guardian_app")
    op.execute("GRANT SELECT, INSERT, DELETE ON sessions TO guardian_app")
    op.execute("""
        GRANT SELECT, INSERT, DELETE, UPDATE (state, encrypted_details, file_hash)
        ON files TO guardian_app
    """)
    op.execute("GRANT SELECT, INSERT, UPDATE (finished_at) ON uploads TO guardian_app")
    op.execute("GRANT SELECT, INSERT ON chunks TO guardian_app")
    op.execute("GRANT SELECT, INSERT, UPDATE (stored) ON pieces TO guardian_app")
    op.execute("GRANT SELECT, INSERT, DELETE ON file_keys TO guardian_app")


def downgrade() -> None:
    op.execute("DROP TABLE file_keys, pieces, chunks, uploads, files, sessions, invites, users")
