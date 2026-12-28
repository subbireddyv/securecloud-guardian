# Decisions

## Login: OPAQUE with a small Node service

OPAQUE (RFC 9807) never sends the password. A stolen database alone is also not
enough to start guessing passwords. `@serenity-kit/opaque` was reviewed by
7ASecurity and runs in both the browser and Node.

I found no well-known Python version. `opaque-snake` was at 0.1.1 with no review
that I could find. The cost of this choice is one extra container.

The library contains one `new Function` call, which the Content-Security-Policy
blocks. It is a fallback for browsers without `globalThis`. A browser test runs the
library under the real policy to show that it is not needed.

## Wrapping file keys: HPKE

HPKE (RFC 9180) is a standard, and auth mode also proves who sent a key. That
avoids a second key pair for signatures. `@hpke/core` is active and runs on
WebCrypto, but I found no independent audit of it. P-256 was chosen because every
current browser supports it.

## Secret sharing: `shamir-secret-sharing`

It is small, has no dependencies, and was audited by Cure53 and Zellic.

## Reed-Solomon: `pyeclib`

It is maintained by the OpenStack Swift community and has a BSD licence. `zfec` is
GPL and had no ready build for Python 3.14. `reedsolo` is pure Python and was last
released in 2023.

`pyeclib` has no Windows build, so the backend tests run in Docker.

## Our own chunk layout

No ready library was found for encrypting a file in ordered chunks with WebCrypto.
The cipher is the browser's own AES-GCM, but the order, labels and nonces are
defined by this project. This part needs the most testing.

## File hash inside each wrapped key

All receivers of a file have the same file key, so AES-GCM alone cannot stop one of
them from replacing the content. Putting a hash of the encrypted file in the HPKE
info ties the content to the sender. A signature would also work but needs a second
key pair. The cost is that sharing can start only after the whole file is encrypted.

## Base32 without a library

The recovery code uses about 20 lines of our own Base32. It is text encoding, not
cryptography, and it is tested with the official RFC 4648 vectors.

## File details cannot be edited

A fixed nonce is safe because each details key encrypts one message. Allowing edits
would need random nonces and a way to detect old versions. Uploading again is
simpler.

## One secrets volume per service

A hacked service can read only its own secrets. The `init` container makes them, so
the app starts with one command and has no secret file that could be committed.

## Versions held back

- PostgreSQL 18, because 19.0 was only weeks old.
- TypeScript 6, because `typescript-eslint` did not support 7.
- Python 3.14, because not every library had builds for 3.15.

## Username as the OPAQUE identifier

An unknown name has no user ID, so an ID-based identifier would make real and unknown
names answer differently. The cost is that usernames cannot change.

## One backend process

Login states, request limits and locks are kept in memory. That is simple and keeps
secrets out of the database. The app cannot run several backend processes without
moving them somewhere shared.

## Tests use their own copy of the app

The audit log cannot be cleaned, so tests must not write to the real database. The
check script starts a second copy with the project name `scg-test`, its own volumes and
no open port, and removes it at the end.

## Pieces are streamed between the backend and the nodes

`httpx` keeps whole requests and replies in memory until the next garbage collection.
With several uploads and downloads at once, the backend needed more than its limit of
256 MiB. Streaming fixed that. The backend image also sets `MALLOC_MMAP_THRESHOLD_`, so
that Linux gets the memory of large buffers back at once.

## Port 8090

Port 8080 is often used by other local projects.

## Website parts

The beams and cards started from Velora UI, and the side menu, layout and table from
Shadcn Admin. Both use the MIT License. Their versions need Tailwind, `motion` and Radix.
Only a few parts are used, so they were rewritten with plain CSS and the browser's own
`<dialog>`. That adds no package and works with the strict policy. The cost is that updates
from those projects have to be copied by hand. The licences are in `THIRD_PARTY_LICENSES`.

## Font

Geist, from the package `@fontsource-variable/geist` 6.0.1. The files are part of the
project. The SIL Open Font License is next to them.

## Open sign-up with one user role

Everybody who is not an admin can upload, share and receive, so separate sender and receiver
roles only made sharing back harder. Sign-up is open by default, and an admin can close it.
Open sign-up needs limits, and it shows if a name is taken. An email check would slow down
false accounts, but it needs a mail service and stores personal data.

## Admin invites only from the command line

An admin page that can create admins would let one stolen admin session create more of them.
The person who runs the server already controls everything, so the command adds no new risk.

## Known keys are found by username

The username is what people type and compare. If the list used the user ID, the server could
answer with a new ID and a new key, and the browser would see an unknown person instead of
a changed key.
