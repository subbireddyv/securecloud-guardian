# Design

Phase 1 contains the services, secrets, database roles, audit table and health
checks. Phase 2 adds the encryption, splitting and key code, which nothing calls
yet. Everything else here is the design for later phases.

## Services

| Service | Job | Networks |
|---|---|---|
| `web` | nginx. Serves the website and passes `/api` to the backend | `public`, `api` |
| `backend` | FastAPI. Users, sessions, shares, audit log, Reed-Solomon | `api`, `database`, `login`, `nodes` |
| `auth` | Node. The server side of OPAQUE. Has no database | `login` |
| `db` | PostgreSQL | `database` |
| `node1` to `node5` | Store encrypted pieces, one data volume each | `nodes` |
| `init` | Creates the secrets on the first start, then exits | none |
| `migrate` | Updates the tables as the owner role, then exits | `database` |

Only `web` is reachable from the host, on `127.0.0.1:8090`. The other networks
are internal, so those services cannot reach the internet.

## Secrets

`init` writes random secrets to one volume per service. Each service mounts only
its own volume, read-only.

| Volume | Holds |
|---|---|
| `db-secrets` | Administrator, owner and backend database passwords |
| `migrate-secrets` | Owner password |
| `backend-secrets` | Backend database password, five node tokens |
| `auth-secrets` | OPAQUE setup |
| `node1-secrets` to `node5-secrets` | That node's token |

If only some secrets are missing, `init` stops and changes nothing. New secrets
would not match the existing data. Losing the OPAQUE setup breaks every password
login, but recovery codes would still work.

## Database roles

| Role | Used by | Rights |
|---|---|---|
| `postgres` | First start only | Built-in administrator. Creates the two roles below |
| `guardian_owner` | `migrate` | Owns the database and tables |
| `guardian_app` | `backend` | Only the rights each table needs. Cannot create or change tables |

On `audit_log`, `guardian_app` can only SELECT and INSERT. It cannot set the ID
or time of an entry, so it cannot backdate one.

## Health checks

- `GET /api/health/live` replies when the backend process runs.
- `GET /api/health/ready` checks the database, `auth` and every node in parallel.
  Each check stops after 2 seconds.

| Status | Meaning | HTTP |
|---|---|---|
| `ok` | Everything is up | 200 |
| `degraded` | 3 or 4 nodes are up, so files can still be read | 200 |
| `down` | The database or `auth` is down, or fewer than 3 nodes are up | 503 |

## Keys

All keys are made in the browser.

| Key or data | Protected by |
|---|---|
| File key, new for each file | Wrapped with the public key of each person who has access |
| Private key, one P-256 pair per user | Encrypted with a key derived from the master key |
| Known-keys list | Encrypted with a different key derived from the master key |
| Master key, 32 random bytes | Shamir, any 2 of 3 shares |
| Share 1 | Encrypted with a key derived from the OPAQUE export key |
| Share 2 | Held by the server |
| Share 3 | The recovery code, shown once and never sent |

### Key derivation

Every derived key uses HKDF-SHA256 with an empty salt and 32 bytes of output.
Labels are ASCII. `||` means the bytes are joined. IDs are 16-byte UUIDs.

| Derived key | Input | Info |
|---|---|---|
| Content key | File key | `scg/v1/file-content` \|\| file ID |
| Details key | File key | `scg/v1/file-details` \|\| file ID |
| Private-key key | Master key | `scg/v1/private-key` \|\| user ID |
| Known-keys key | Master key | `scg/v1/known-keys` \|\| user ID |
| Share 1 key | OPAQUE export key | `scg/v1/share-1` \|\| user ID |
| Recovery proof | Share 3 | `scg/v1/recovery-proof` \|\| user ID |

## File format

All encryption is AES-256-GCM with a 128-bit tag.

### Chunks

- The file is cut into 4 MiB chunks. The last one may be shorter. An empty file
  has one empty chunk. The limit is 512 MiB, which is 128 chunks.
- Nonce, 12 bytes: 4 zero bytes, then the chunk number as a big-endian 64-bit
  integer, starting at 0.
- Additional data: `scg/v1/chunk` || file ID || chunk number || total chunks.
  Both numbers are big-endian 32-bit integers.

A changed, moved or missing chunk therefore fails to decrypt. The content key is
new for each file, so a chunk number is never repeated with the same key.

### File details

The details are UTF-8 JSON with the fields `name`, `type`, `size` and `chunks`.
Spaces are added until the length is a multiple of 256 bytes, which hides the exact length
of the name.

- Nonce: 12 zero bytes.
- Additional data: `scg/v1/file-details` || file ID.

**Details cannot change after upload.** The details key encrypts exactly one
message, so its fixed nonce is used once. Renaming would encrypt a second message
with the same key and nonce, which breaks AES-GCM. A new name needs a new upload
with a new file key.

### File hash

The file hash covers every encrypted byte of a file. WebCrypto cannot hash data in
steps, so it is a hash of hashes:

    SHA-256( "scg/v1/file-hash" || file ID || SHA-256(encrypted details)
             || total chunks || SHA-256(chunk 0) || SHA-256(chunk 1) || ... )

Each chunk hash covers the ciphertext and its tag. The total is a big-endian 32-bit
integer. The hash is part of the HPKE info of every wrapped file key.

This is needed because everyone who can open a file has the same file key. Without
it, one receiver could encrypt other content that passes every AES-GCM check.

### Retries

A retry sends the same encrypted bytes again. The browser never encrypts a chunk
or the details a second time. If the page reloads, the upload starts again with a
new file ID and file key, because the file on disk may have changed.

### Pieces

The backend applies Reed-Solomon to each encrypted chunk, using `pyeclib` in
`liberasurecode_rs_vand` mode. It makes 5 pieces, any 3 of which rebuild the chunk.
It stores a SHA-256 hash of each piece in PostgreSQL and sends one piece to each
node. The hash covers the whole piece, including the 80-byte `pyeclib` header. The hashes are never stored on the
nodes.

## Other encrypted records

The encrypted private key, share 1 and known-keys list share one format:

    version (1 byte, value 1) || nonce (12 random bytes) || ciphertext and tag

Every save uses a new random nonce. The additional data is the same label as the
key's info, followed by the user ID. A record cannot be moved to another user or
used as another type.

Before encryption, the private key is in PKCS#8 form, the standard WebCrypto
export.

The known-keys list is JSON: user ID, public key, when it was first seen, and
whether the user confirmed the fingerprint. The server can still return an older
version of the list. See the threat model.

## Sign-up

1. An admin creates a one-time invite with a role. A command in the backend
   container creates the first admin invite.
2. The browser runs OPAQUE registration with the user ID as the identifier. It
   uses Argon2id with 64 MiB of memory, 3 passes and 4 lanes.
3. The browser makes the key pair, master key and shares.
4. The user types part of the recovery code. Only then is the account active.

## Login

1. The browser sends the first OPAQUE message.
2. The backend asks `auth` for the reply. It keeps the returned login state and
   sends the browser the reply and a random login ID.
3. The browser sends the final message with the login ID.
4. The backend removes the state, then asks `auth` to check the message.
5. On success the backend starts a session and releases encrypted share 1,
   share 2 and the encrypted private key.
6. The browser opens share 1, joins it with share 2 and opens the private key.

Rules for the login state:

- It stays in the backend's memory. It is never logged, stored in the database or
  sent to the browser.
- It is removed before the check, so it works once, even if the check fails.
- It expires after 60 seconds, and the number of waiting logins is limited.
- A backend restart loses it. The user logs in again.

This needs a single backend process. For an unknown user, OPAQUE still produces a
normal-looking reply.

Sessions use an `HttpOnly`, `SameSite=Strict` cookie. Keys stay in page memory,
so refreshing the page means logging in again.

## Upload

1. The backend returns a single-use upload ID and a file ID.
2. The browser makes the file key and encrypts the details and chunks.
3. The backend splits each chunk and stores the pieces. At least 4 nodes must
   accept them. With 4, the file is marked as needing repair.
4. The browser calculates the file hash from the bytes it encrypted, wraps the file
   key for the owner with that hash, and finishes the upload. The upload ID is closed for good.

A repeated chunk with the same content is accepted without storing it again. One
with different content is refused.

## Download

1. The backend checks access, then returns the wrapped key, file hash and encrypted
   details. The wrapped key opens only with the hash that the sender used.
2. For each chunk it checks piece hashes, ignores bad pieces, and rebuilds the
   chunk from any 3 good ones.
3. The browser decrypts every chunk and calculates the file hash again from the
   bytes it received. It never trusts the server's value alone.
4. It offers the file only if every chunk passes, the size matches the details, and
   its own hash equals the one that opened the wrapped key.

## Sharing

The file key is wrapped with HPKE (RFC 9180) in auth mode, using
DHKEM(P-256, HKDF-SHA256), HKDF-SHA256 and AES-256-GCM. Auth mode uses the
sender's private key, so the receiver can check who wrapped the key.

Info: `scg/v1/share` || file ID || sender ID || receiver ID || file hash

The wrapped key is 113 bytes: the HPKE `enc` value (65), then the ciphertext and
tag (48).

A wrapped key does not open for another file or user, or with another file hash.
When sharing, the sender uses only the hash that opened their own wrapped key, not
a new value from the server. The owner's own copy
uses the same format, with the owner as sender and receiver.

Before sharing, the browser compares the receiver's public key with the known-keys
list. A new key shows its fingerprint, which is the first 20 bytes of the SHA-256
of the uncompressed public key, in hex. A changed key stops sharing until the
user confirms it.

Removing a receiver deletes their wrapped key and blocks new downloads at once.

## Recovery

1. The browser derives the recovery proof from the code and sends the proof. The
   server stores only its SHA-256 hash.
2. If the proof matches, the server releases share 2 and the encrypted private
   key. Shares 2 and 3 rebuild the master key.
3. The user sets a new password. The browser makes three new shares and a new
   code. The server replaces the old records and ends all sessions.

The master key does not change, so the private key and known-keys list still open.
Shamir cannot detect a wrong share. A wrong master key shows up when the private
key fails to decrypt.

The code is a version byte, the 33-byte share and the first 4 bytes of their
SHA-256. It is written in Base32 (RFC 4648) without padding, in groups of 4 split
by `-`. Case and spaces are ignored. The last part catches typing mistakes.

If both the password and the code are lost, the files are lost.

## Roles

| Action | Admin | Sender | Receiver |
|---|---|---|---|
| Invite, disable and list users | yes | no | no |
| Read the audit log | yes | no | no |
| Upload and share files | no | yes | no |
| Download files shared with them | no | yes | yes |

## Tables

Only `audit_log` exists in Phase 1.

| Table | Main contents |
|---|---|
| `users` | Name, role, state, OPAQUE record, public key, encrypted private key, encrypted share 1, share 2, recovery proof hash, encrypted known-keys list |
| `invites` | Hash of the invite token, role, expiry, used time |
| `sessions` | Hash of the session token, user, expiry |
| `uploads` | File, owner, state, expiry |
| `files` | Owner, encrypted details, number of chunks, file hash, state |
| `pieces` | File, chunk number, node, SHA-256 |
| `file_keys` | File, sender, receiver, wrapped key |
| `audit_log` | Time, actor, action, target, details |
