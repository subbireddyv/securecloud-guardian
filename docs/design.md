# Design

This describes how the app works. All of it is built: the services, the encryption and
key code, the API, the storage nodes and the website. A separate set of attack tests comes later.

## Services

| Service | Job | Networks |
|---|---|---|
| `web` | nginx. Serves the website and passes `/api` to the backend | `public`, `api` |
| `backend` | FastAPI. Users, sessions, shares, audit log, Reed-Solomon | `api`, `database`, `login`, `nodes` |
| `auth` | Node. The server side of OPAQUE. Has no database | `login` |
| `activity` | Python. Looks for unusual activity and writes warnings | `activity` |
| `db` | PostgreSQL | `database`, `activity` |
| `node1` to `node5` | Store encrypted pieces, one data volume each | `nodes` |
| `init` | Creates the secrets on the first start, then exits | none |
| `db-roles` | Creates the role of `activity` if it is missing, then exits | `database` |
| `migrate` | Updates the tables as the owner role, then exits | `database` |

Only `web` is reachable from the host, on `127.0.0.1:8090`. nginx uses the same port inside its container, so the address in
the browser is the same for users and tests. The other networks
are internal, so those services cannot reach the internet.

## Secrets

`init` writes random secrets to one volume per service. Each service mounts only
its own volume, read-only.

| Volume | Holds |
|---|---|
| `db-secrets` | Administrator, owner, backend and activity database passwords |
| `migrate-secrets` | Owner password |
| `backend-secrets` | Backend database password, five node tokens, the key for the user IDs of deleted accounts |
| `auth-secrets` | OPAQUE setup |
| `activity-secrets` | Activity database password |
| `node1-secrets` to `node5-secrets` | That node's token |

If only some secrets are missing, `init` stops and changes nothing. New secrets
would not match the existing data. The only exception is a part that was added in a later
version: if all secrets of that part are missing, `init` adds them. Losing the OPAQUE setup breaks every password
login, but recovery codes would still work.

## Database roles

| Role | Used by | Rights |
|---|---|---|
| `postgres` | First start, and `db-roles` at every start | Built-in administrator. Creates the roles below |
| `guardian_owner` | `migrate` | Owns the database and tables |
| `guardian_app` | `backend` | Only the rights each table needs. Cannot create or change tables |
| `guardian_activity` | `activity` | Reads two views, adds warnings and saves its own progress. See Activity warnings |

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
| Known-keys list, and the folder of each file | Encrypted with two other keys derived from the master key |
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
| Folder key | Master key | `scg/v1/folder` \|\| user ID |
| Share 1 key | OPAQUE export key | `scg/v1/share-1` \|\| user ID |
| Recovery proof | Share 3 | `scg/v1/recovery-proof` |

The recovery proof has no user ID in its label, because the browser does not know the
ID before login. The share is random, so two users never have the same proof.

## File format

All encryption is AES-256-GCM with a 128-bit tag.

### Chunks

- The file is cut into 4 MiB chunks. The last one may be shorter. An empty file
  has one empty chunk. The limit for uploads is 400 MiB, which is 100
  chunks. Stored files of up to 512 MiB, from before this limit, can still be opened.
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

### Folders

A folder is a list of names from the top down, stored with each file. There is no list of folders, so
an empty folder does not exist, and a file without one is shown at the top.

- The list is UTF-8 JSON, filled with spaces to a multiple of 256 bytes, at most 4096. It is encrypted
  with the folder key of the owner and a random nonce, in the format of the other records below.
- Additional data: `scg/v1/folder` || file ID. So the server cannot give a file the folder of another.
- Only the owner gets it. A receiver sees the file without its folder.
- A name must not be empty, `.` or `..`, or contain `/`, `\` or a zero byte. There are at most 20
  levels with 255 characters each. The browser checks this before the upload and after decryption.
  Hidden characters are shown as their code, as in file names.

The server learns if a file is in a folder, and roughly how long the path is. It does not learn which
files are in the same one.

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

The known-keys list is JSON: username, user ID, public key, when it was first seen, and
whether the user confirmed the fingerprint. The server can still return an older
version of the list. See the threat model.

## Limits

These are settings of the backend, except the rules for names and the sizes of encrypted records.

| Limit | Value |
|---|---|
| User ID | 3 to 32 characters from `a-z 0-9 . _ -` |
| First and last name | 1 to 60 characters each |
| Phone number | `+`, country code, 8 to 15 digits |
| Invite for a user | Works once, within 7 days |
| Invite for an admin | Works once, within 24 hours from the website, 7 days from the command |
| Folder upload | 2000 files at once, 20 levels. Checked in the browser |
| Sign-up, after the first step | 30 minutes. The person saves the recovery code in this time |
| Account that was not activated | Removed after 1 hour. Its name is free again then |
| New accounts without an invite | 30 per hour in the whole system |
| Waiting accounts without an invite | 20 in the whole system |
| Waiting login | 60 seconds |
| Session | 8 hours |
| Recovery, after the code was accepted | 10 minutes |
| New recovery code, after the password was accepted | 10 minutes |
| Unfinished upload | 24 hours |
| Storage per user | 2 GiB of encrypted data. Unfinished uploads count. An admin can change it |
| Storage for all users together | 20 GiB of encrypted data. An admin can change it |
| Known-keys list | 192 KiB |
| Encrypted file details | 4 KiB plus the 16-byte tag |
| Logins, sign-ups and recoveries | 10 of each per minute and address |
| Looking up a person | 30 per minute and address |
| New uploads | 60 per minute and address |
| All requests | 1200 per minute and address |

The nodes need about 1.7 times the stored size, because 5 pieces are kept and 3 are
enough. The total limit also counts deleted files until every node has removed its
pieces. The limits are checked while the settings row is locked, so many requests at the
same moment cannot pass them together.

Request limits are kept in the backend's memory. They use the address that nginx
sees. nginx overwrites `X-Real-IP`, so a value sent by the client has no effect.
With Docker Desktop, every browser on this computer has the same address.

Uploading a folder reaches two of these numbers. The browser waits when it has started 60 uploads in a
minute, so the rest follows by itself. And 74 uploads or 37 deletions in 10 minutes (185 and 93 in 24
hours) cause an activity warning, so a folder with 74 or more files causes one. It is only a warning.

## User IDs, email addresses and phone numbers

A person can log in with each of the three. They are cleaned before use: spaces around them are removed
and capitals are lowered. In a phone number, spaces, dots, dashes and brackets are removed too. The app
sends no email and no SMS, so **it does not check that an address or number belongs to the person**.

**How this fits to OPAQUE.** OPAQUE needs one identifier for each login record, and the first reply of the
server depends on it. If an email login used the record of the user ID, both would give the same first
bytes, and anyone could test which user ID belongs to an email. So each of the three names has its own
OPAQUE record, made from the same password with its own random numbers. Each record has its own copy of
the encrypted share 1. The table `login_names` holds them.

The name is the identifier, and not an ID, because an unknown name has no ID. OPAQUE then answers in the
same way whether the name exists or not: the first 32 bytes depend only on the name and the request, and
the rest changes every time.

The user ID cannot change. The database does not give the backend the right to do it. Email and phone can
change, with the password. The browser then makes a new record for the new name.

After an account is deleted, its email and phone can be used again. Its user ID cannot, so nobody can
pretend to be the old user. The server keeps only an HMAC-SHA256 of it, with a key from its secrets.

First and last names, email addresses and phone numbers are **not encrypted in the database**, because an
admin must be able to see them. Other users see only the user ID.

## Sign-up

Anyone can create an account. An admin can change this to invite only, and back. A sign-up without an
invite always gets the role `user`, and the browser cannot ask for another one. An admin account needs an
admin invite. There are two ways to get one:

- With a command on the server. It is needed for the first admin, and helps if every admin is locked out:

      python -m app.cli invite-admin

- From an admin, on the page Invites. The admin must type their own password again, and the audit log
  records it.

There is no default admin and no default password.

1. The browser runs OPAQUE registration once for each name. It uses Argon2id with 64 MiB of memory,
   3 passes and 4 lanes.
2. The server checks the details, the sign-up mode or the invite, and whether the names are free. It
   returns the user ID and a sign-up token that works once. An admin can leave out email and phone.
3. The browser makes the key pair, master key and shares, and shows the recovery code once,
   with Copy and Download. Nothing is stored on the server yet.
4. The user chooses **I saved it**, or **Skip for now** and confirms a warning. The browser then sends
   the protected records with the token. The server checks the mode, the invite, the limits and
   the names again. An invite is now used, and the account waits for activation.
5. The browser sends the recovery proof at once. The server compares it with the stored hash,
   activates the account, and remembers if the code was saved or skipped.

If the page is closed before step 4, there is no account, and the names and the invite stay free.
If the connection breaks between steps 4 and 5, the names stay taken until the waiting account is
removed, after at most 1 hour.

If two people sign up with the same name at the same moment, the database accepts one. The
other goes back to the form, which says that the name is taken and that the code they saw does not work.

The server cannot check that a person really saved the code. It only knows which button was pressed,
in `users.recovery_code_saved`. After **Skip for now** the code that was on the page would still work.
My files, or Overview for an admin, then shows a reminder. It can be closed, and comes back with the next
login. Accounts from before this choice count as saved, because they had to type parts of their code.

The limits on new and waiting accounts are for sign-ups without an invite. Invites still
work when the limits are reached.

### Accounts from before the personal details

The database migration gives each of them a login name with their old record. They log in as before,
with empty details, and can add them on the Account page. My files shows a hint until they do.

## Password rule

A new password needs at least 12 characters, with an uppercase letter, a lowercase letter,
a number and a special character. It must not be a common password with small changes, such
as `P@ssw0rd2026!`, or contain the user ID. The page shows each rule and marks it when it
is met. The rule is used at sign-up, with and without an invite, in recovery, and when the
password is changed. The login page does not use it, so older passwords still work.

**The server cannot check this rule.** It never sees a password, and the page does not send
the result of the check, because the server could not trust it. Somebody who changes the page
or writes their own client can choose a weak password for their own account. The list of
common passwords is short and part of the page. Asking an outside service about leaked
passwords would tell it something about the password.

## Login

1. The browser sends the user ID, email or phone number, and the first OPAQUE message.
2. The backend asks `auth` for the reply. It keeps the returned login state and
   sends the browser the reply and a random login ID.
3. The browser sends the final message with the login ID.
4. The backend removes the state, then asks `auth` to check the message.
5. On success the backend starts a session and releases the user ID, encrypted
   share 1, share 2 and the encrypted private key.
6. The browser opens share 1, joins it with share 2 and opens the private key.

Rules for the login state:

- It stays in the backend's memory. It is never logged, stored in the database or
  sent to the browser.
- It is removed before the check, so it works once, even if the check fails.
- It expires after 60 seconds, and the number of waiting logins is limited.
- A backend restart loses it. The user logs in again.

The browser already notices a wrong password in step 3. It then sends a final message that
the server refuses, so that the failed login is recorded. A login that is never finished is
recorded as failed when its state expires.

This needs a single backend process. Unknown, disabled and not yet activated users
all get the same replies as a user with a wrong password. The page says "Wrong user name or password."

Sessions use an `HttpOnly`, `SameSite=Strict` cookie. The database stores only a hash
of its value. Every request checks that the user is still active. Keys stay in page
memory, so refreshing the page means logging in again.

### Logout and expiry

A session ends in the page on logout, when its 8 hours are over, when the server refuses
it, or when another tab logs out or logs in. The page asks the server every 30 seconds and
when the tab becomes visible. Then it:

- stops running uploads and downloads,
- drops its references to the keys and removes file names and people from the page,
- shows the login page. Back cannot show the files again, because every page of the app
  needs the session object, and that is gone.

JavaScript cannot overwrite memory for certain. A key may stay in the memory of the
browser until it reuses that space. The worker that handled the password is closed after
each use.

When the last session of a user ends, the server removes their unfinished uploads.

`SameSite` does not separate ports: every other program on `localhost` counts as the
same site. The backend therefore checks the `Origin` header on every request that
changes something, and refuses a missing or different one.

## Changing the password

1. The browser proves the current password with a new OPAQUE login. An open session alone is
   not enough.
2. It registers the new password for every name, encrypts share 1 for each, and sends the records.
3. The server replaces all of them at once and ends all other sessions of the user.

The shares do not change, so the recovery code stays the same.

A new email address or phone number works in the same way, for that name only. A new first or last name
needs only the login.

## Deleting an account

The page says what is lost and asks for the password and a confirmation. In one transaction, the server
removes the user with all details, login records, keys and sessions, all wrapped keys that the user gave
or received, and the hash of any invite. The user's files lose their owner and their names. A database
function does this, because the backend itself has no right to change the owner of a file.

The pieces are deleted next. If a node is down, the backend tries again every minute until it is back.

The audit log keeps the older entries of the user and one that the account was deleted. They hold only the
random user ID, which no longer leads to a person. The last admin cannot delete their account. Old backups
still hold the account.

## Upload

1. The browser sends the file size. The backend checks the storage limit and returns
   a single-use upload ID and a file ID.
2. The browser makes the file key and encrypts the details and chunks.
3. The backend splits each chunk and stores the pieces. At least 4 nodes must
   accept them. With 4, the file is marked as needing repair. With fewer, the chunk
   is refused and can be sent again.
4. The browser calculates the file hash from the bytes it encrypted, wraps the file
   key for the owner with that hash, and finishes the upload.
5. The backend calculates the file hash again from the chunks that it received. It
   refuses a wrong one. Otherwise it closes the upload ID for good.

The reply to each chunk names the nodes that stored their piece. The upload picture in
the browser is drawn from these replies.

A repeated chunk with the same content is accepted without storing it again. One
with different content is refused.

Every chunk must have the exact size that follows from the file size. nginx accepts
4 MiB plus the tag on the chunk route only, and 32 KiB on every other route.

nginx collects each chunk in memory, also from somebody who is not logged in. So it takes at most 16
chunks at once, uploads and downloads together, and answers 503 to the others. The website sends a
refused chunk again after 0.5 and 1.5 seconds. The limit counts all users together, because with
Docker Desktop they all have the same address.

The owner can cancel an upload that is not finished. The browser also does this after an
error. The space is free at once, and the pieces are deleted. An upload that is not
finished in time is removed in the same way.

## Download

1. The backend checks access, then returns the wrapped key, file hash and encrypted
   details. The wrapped key opens only with the hash that the sender used.
2. For each chunk it checks piece hashes, ignores bad pieces, and rebuilds the
   chunk from any 3 good ones.
3. The browser decrypts every chunk and calculates the file hash again from the
   bytes it received. It never trusts the server's value alone.
4. It offers the file only if every chunk passes, the size matches the details, and
   its own hash equals the one that opened the wrapped key.
5. It reads the whole unlocked file once more before saving it. If that fails, nothing is saved, and
   the page tells the user to download the file again.

### Large files

The unlocked file is in the browser's own storage until it is saved. Edge on Windows sometimes loses a
very large one. The saving then failed without any message. Step 5 notices this. Tested without a test tool:

| Browser | Size | Saved |
|---|---|---|
| Edge 159, Windows | 512 MiB | 16 of 20 |
| Edge 159, Windows | 512 MiB, with step 5 | 4 of 5, and the app reported the lost one |
| Edge 159, Windows | 448 MiB | 14 of 14 |
| Edge 159, Windows | 400 MiB | 24 of 24, 10 of them with step 5 |
| Chrome 159, Windows | 512 MiB | 10 of 10 |
| Chromium 161, in a container | 512 MiB | 16 of 16 |

So uploads are limited to 400 MiB. This makes a loss unlikely, but these few runs do not prove that it never
happens. Why Edge loses the file is not known. In one more test, controlled by a test tool, the page in Edge
crashed while it downloaded 512 MiB. The computer had little free memory at that time, and three
repeats worked. All runs are in [limits.json](../results/limits.json).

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

The sender types the exact user ID. An email address or phone number does not work here. There is no list of users and no search by a part of
a name. The browser shows the fingerprint of the key: the first 20 bytes of the SHA-256 of
the uncompressed public key, in hex and as a pattern of 160 squares, one for each bit.

The browser compares the key with the known-keys list:

| State | Meaning |
|---|---|
| Not checked | The key is new, or nobody has confirmed its fingerprint. Sharing is allowed |
| Checked | The user confirmed that the fingerprint matches |
| Key changed | It differs from the remembered key. Sharing stops until the user confirms the new one |

An entry is found by username. The server therefore cannot hide a changed key by giving
the name a new user ID. The senders of received files are compared in the same way.

The server stores the encrypted list with a version number. A save names the version that
it started from. If another tab saved first, the server refuses. The browser then reads the
new list, applies its change to that, and tries again. Two tabs cannot overwrite each other.

The owner sees who has access to each file. Removing a receiver deletes their wrapped key
and blocks new downloads at once.

## Recovery

1. The browser derives the recovery proof from the code and sends it with the
   user ID, email or phone number. The server stores only the SHA-256 hash of the proof. A wrong name and a
   wrong code get the same reply.
2. If the proof matches, the server releases the user ID, share 2 and the encrypted
   private key. Shares 2 and 3 rebuild the master key. It also returns the user ID, because the
   password must not contain it.
3. The user sets a new password, which must follow the password rule. The browser makes three new shares and a new code.
4. The browser shows the new code. Only when the user chooses **I saved it** does it send the new
   records. Until that moment the old password and code still work, also if the page is closed.
5. The server replaces the old records and ends all sessions.

The master key does not change, so the private key and known-keys list still open.
Shamir cannot detect a wrong share. A wrong master key shows up when the private
key fails to decrypt.

The code is a version byte, the 33-byte share and the first 4 bytes of their
SHA-256. It is written in Base32 (RFC 4648) without padding, in groups of 4 split
by `-`. Case and spaces are ignored. The last part catches typing mistakes.

If both the password and the code are lost, the files are lost.

### A new code without a recovery

A person who is logged in can make a new code on the Account page, as often as they want.

1. The browser proves the current password with a new OPAQUE login. An open session alone is not enough.
2. It opens the master key with the password, and splits the same master key into three new shares. It
   registers the same password again for every name, because share 1 is encrypted for each.
3. It shows the new code. When the user chooses **I saved it**, it sends the login records with the
   new share 1, share 2 and the hash of the new proof. The server replaces all of them in one transaction.

The old share 3 does not fit to the new share 2, and the server has no hash of its proof any more, so the
old code stops working. The master key, the private key, the files, the shares with other people, the
password and the open sessions stay the same. If the password or a name was changed in between, the server
refuses and nothing changes.

## Storage nodes

Each node offers three actions to a caller with its token: save a piece, read a
piece, and delete all pieces of a file. A piece is named by file ID and chunk number.
Node 1 holds the first piece of every chunk, node 2 the second, and so on.

A piece is written to a temporary file, flushed to disk, and then moved to its final
name in one step. A crash can leave a temporary file but never a half-written piece.
Temporary files are removed when the node starts.

## Deleting and cleaning up

Deleting a file removes its wrapped keys at once, so nobody can open it. The pieces
are deleted next. If a node is down, the backend tries again every minute until all
nodes have confirmed.

The same task removes expired uploads, sessions, invites and accounts that were never
activated.

## Repair

`python -m app.cli repair` reads every piece of every file and compares it with its
hash. It rebuilds missing or bad pieces from 3 good ones and saves them again. It
reports chunks that have fewer than 3 good pieces.

## Disabling a user

The page Users shows the user ID, name, email, phone, role, state, space and date of everybody. The search runs
in the browser and is not sent. An admin can disable another user, and enable them again. A disabled user's sessions and
unfinished uploads end at once, and they cannot log in or recover. Files that they shared
earlier stay available to the receivers.

Admins cannot disable themselves. The rows of the active admins are locked during the
change, so two admins cannot disable each other at the same moment. One active admin
always remains.

## Audit log

Each entry is saved in the same transaction as the action. It holds the time, the user, the
action, the target and, for file actions, the size. The activity warnings are made from it.

| Group | Actions |
|---|---|
| Accounts | Sign-up, activation, login, failed login, logout, password change, recovery started, finished and failed, new recovery code, name changed, contact changed, account deleted |
| Files | Upload, cancelled upload, download, share, removed share, delete, repair |
| Admin | Invite created and removed, user disabled and enabled, space limits, sign-up mode, activity warning closed as fine or handled |

The log never holds file names, passwords, keys, tokens or a name that somebody typed. It
holds user IDs, and the names are looked up when an admin reads it. A failed login for an
unknown name says only "unknown user", because people sometimes type their password in the
name field.

A download is recorded when it starts, and again only after 10 minutes. Asking for a later
part of the file first does not avoid the entry. An entry shows that a download was started,
not that it was completed.

## Activity warnings

The `activity` service writes a warning for the admins if a user passes the limit of a simple rule,
such as many downloads in 10 minutes. A machine learning model compares the same activity with the
user's own past and says if it agrees. How the score is made, the tests and the results are in
[Activity warnings](activity-warnings.md).

The service only warns. It has no way to change a user, a session or a file.

**What it can read.** Its database role has no rights on `audit_log` or `users`. It reads the
view `activity_events`, which has four columns: user ID, time, kind of action and size. A failed
login counts for the account that somebody tried to open. The view leaves out failed logins for
unknown names. There are no usernames, file IDs, file names or keys in it. The view
`activity_history` says which users have enough activity.

**What it can write.** It can add a row to `activity_warnings` with the user, time, score, what found
it and the reason. While a warning is open, it can raise it, so one event stays one warning. A trigger
in the database refuses any change to a closed warning. It cannot close or delete one. In
`activity_service` it can update two times: up to when it has checked, and when it last ran. The
page needs the second one to say that the service is stopped.

**What it can reach.** Its network has only `db` in it and no way to the internet. The container
runs without root rights and cannot change its own files.

**The model file.** `activity/model/activity.joblib` is part of the project. Loading a joblib file
can run code, so the service first compares the SHA-256 of the file with the one in
`app/model_hash.py`. It opens the same bytes that it has checked. If they differ, it does not start.

A warning and the progress are saved in one transaction, so a crash neither loses nor repeats a
warning. If the service has not finished a check for 5 minutes, the page says that it is not
running. `GET /api/health/ready` does not depend on it.

An admin closes a warning with "Looks fine", or with "Mark as handled" after a review. The request
holds the score that the admin saw. If the warning was raised since then, it stays open. Both are
recorded in the audit log and change nothing for the user. The review shows the latest entries of
the audit log for that user.

## API

All bodies are JSON with binary values in Base64url, except chunks, which are raw
bytes. Errors have the form `{"detail": "a_short_code"}`.

| Route | Who |
|---|---|
| `GET /api/signup` | Anyone. Says if sign-up is open |
| `POST /api/signup/start`, `/finish`, `/activate` | Anyone, or with an invite in invite-only mode |
| `POST /api/login/start`, `/finish` | Anyone |
| `POST /api/recovery/start`, `/password`, `/finish` | Anyone with a recovery code |
| `POST /api/logout`, `GET /api/account` | Logged in |
| `POST /api/password/start`, `/finish` | Logged in, with the current password |
| `PUT /api/account/name` | Logged in |
| `POST /api/account/recovery-code/start`, `/finish` | Logged in, with the current password |
| `POST /api/account/contact/start`, `/finish`, `POST /api/account/delete` | Logged in, with the current password |
| `GET /api/overview` | Admin |
| `GET` and `POST /api/invites`, `DELETE /api/invites/{id}` | Admin |
| `POST /api/invites/admin` | Admin, with the current password |
| `GET /api/users`, `POST /api/users/{id}/disable`, `/enable`, `PUT /api/users/{id}/space-limit` | Admin |
| `GET` and `PUT /api/settings` | Admin |
| `GET /api/audit`, optionally for one user | Admin |
| `GET /api/warnings`, `POST /api/warnings/{id}/close` | Admin |
| `GET` and `PUT /api/known-keys` | User |
| `GET /api/receivers/{username}` | User |
| `POST /api/uploads`, `PUT /api/uploads/{id}/chunks/{n}`, `POST /api/uploads/{id}/finish`, `DELETE /api/uploads/{id}` | User |
| `GET /api/files`, `GET /api/files/{id}/chunks/{n}` | User with access |
| `DELETE /api/files/{id}` | Owner |
| `GET` and `POST /api/files/{id}/shares`, `DELETE /api/files/{id}/shares/{user}` | Owner |

A file that belongs to somebody else gives the same 404 as one that does not exist.

## Roles

| Action | Admin | User |
|---|---|---|
| Invite, list, disable and enable users | yes | no |
| Change the sign-up mode and the space limits | yes | no |
| Read the audit log | yes | no |
| Read and close activity warnings | yes | no |
| Upload, share and receive files | no | yes |

The server checks the role on every request. The pages only follow it: after login, admins
see the admin pages and users see their files.

## Website

- Keys and file names are only in the memory of the page. Moving between pages does not
  load a new page, so an upload goes on. A reload needs a new login.
- Uploads can be cancelled one by one.
- The password steps run in a worker, because Argon2id would freeze the page.
- `localStorage` holds only the choice of light or dark mode. Dark is the default.
- The search compares names in the browser. The text is never sent or stored.
- Beams follow real data. On the home page, none goes to a node that is down. During an
  upload, they move only while a part is on its way, and a bar grows when its node has
  confirmed a piece.
- The file list names the nodes without their piece of a file. For every part of the file
  the browser counts the nodes that are up and have a piece. With 3 or more for every part,
  it says that the file can be opened. This uses what the server has recorded. A piece that
  was damaged on a node later is found only by a download or a repair.
- File names are chosen by other people. Characters that are invisible or change the
  direction of text are shown as their code, such as `U+202E`, and saved as `_`. The real
  file type is shown separately. The zero-width joiners stay, because emoji and some
  languages need them and they cannot move text.
- Animations use CSS and small scripts of the project, without a library. They only move things that are
  already on the page. The loop on the home page has a pause button. With "reduce motion" in the
  system settings nothing moves.
- Fonts are part of the project. The policy allows `font-src 'self'`.

## Tables

| Table | Main contents |
|---|---|
| `users` | User ID (`username`), role, state, public key, encrypted private key, share 2, recovery proof hash, if the code was saved, encrypted known-keys list and its version, own space limit |
| `login_names` | User ID, email or phone, its kind, the user, OPAQUE record, encrypted share 1 |
| `user_details` | First and last name |
| `deleted_usernames` | Keyed hashes of the user IDs of deleted accounts |
| `app_settings` | One row: sign-up mode, normal space limit, total space limit |
| `invites` | Hash of the invite token, future user ID, role, expiry, used time |
| `sessions` | Hash of the session token, user, expiry |
| `files` | Owner, state, size, number of chunks, encrypted details, encrypted folder, file hash |
| `uploads` | File, expiry, finished time |
| `chunks` | File, chunk number, SHA-256 of the encrypted chunk |
| `pieces` | File, chunk number, node, SHA-256, whether the node has stored it |
| `file_keys` | File, sender, receiver, wrapped key |
| `audit_log` | Time, actor, action, target, details |
| `activity_warnings` | User, end of the window, score, what found it, reason, state, who closed it and when |
| `activity_service` | One row: checked up to, last check |
| `activity_events`, `activity_history` | Views for the activity service, not tables |
