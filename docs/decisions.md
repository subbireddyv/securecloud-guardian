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

## The typed name as the OPAQUE identifier

An unknown name has no user ID, so an ID-based identifier would make real and unknown
names answer differently. The cost is that user IDs cannot change.

## One login record for each user ID, email and phone

With one shared record, the first reply of a login would show that an email and a user ID belong
together. Three records avoid this. The cost is that the browser runs the slow password step up to three
times at sign-up and for a new password.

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

## At most 16 chunks at once

nginx collects each chunk of 4 MiB in memory. The first limit of 6 never worked: its key was the server name, which
is empty here, and nginx does not count empty keys. In a test, 40 connections without a login stopped nginx.

With a working key, 6 was too low. With 10 users at the same time, 5 of 50 transfers failed, and 3 of 50 with a
limit of 8. With 10 and with 16 none failed. 16 leaves room for more users, but nginx needs 128 MiB
instead of 64 MiB for it. In the test with 40 connections it used 76 MiB. The numbers are in
[limits.json](../results/limits.json).

Somebody who holds all 16 places can still block transfers for the others. A limit for each user would need
the login, which nginx does not know.

## Files of up to 400 MiB

Edge on Windows lost some unlocked files of 512 MiB, but none of 400 MiB ([test](design.md#large-files)). Collecting the
file on the disk could allow larger files. It needs more code, and the unlocked content would stay
on the disk until it is removed.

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
false accounts, but it needs a mail service.

## Personal details are readable for admins

An admin should see who the users are, so names, emails and phone numbers cannot be encrypted with the
users' own keys. An encryption with a key on the server would not help against the person who runs it.
So they are plain, in tables of their own, and the docs say so. They are never in the audit log.

## Admins can invite admins

The first version allowed this only on the command line, so that a stolen admin session could not make more
admins. Now an admin can do it on the website, but must prove the password again. A stolen session alone
is still not enough. The code makes a new admin account and does not change an existing user, because a
user has files and an admin must not have any. The command stays for the first admin.

## A deleted user ID is never free again

Other people know a user by this name, and their known-keys lists hold it. Somebody new with the old name
could be taken for the old user. The server keeps a keyed hash, so the list does not show who was here.
Email and phone become free, because a phone number can get a new owner.

## Folders as a part of each file

A table of folders would tell the server which files belong together. Here each file has its own encrypted
path. The cost is that moving a folder would change every file in it, so the app cannot rename or move
folders. Deleting one deletes its files one after the other.

The Back button of the browser does not step through folders, because their names would then be in the
history of the browser.

## Backup of the stopped app

The database, the nodes and the secrets must be from the same moment. Copying all volumes of a stopped app
into one file is simple and complete. The cost is a short break. The scripts never overwrite data.

## Animations without a library

CSS and about 60 lines of code are enough. A library would add code to the page that holds the keys.

## Known keys are found by user ID

The user ID is what people type and compare. If the list used the random internal ID, the server could
answer with a new one and a new key, and the browser would see an unknown person instead of
a changed key.

## Activity warnings with an Isolation Forest

There are no real examples of attacks to learn from, and an Isolation Forest does not need them.
It comes from scikit-learn, which is maintained and has a BSD licence. Each number is compared with
the user's own past, so one model works for quiet and busy users.

In the first test with simulated users, simple fixed rules did better overall. In a second test, the
rules and the model together were not better than the rules alone. What counts as better was written
down before the test. So the rules start the warnings, and the model only says if it agrees. There is
no third test: with more attempts, one of them would look good just by luck.

The model stays as a second opinion. It costs little and tells the admin if the activity is also
unusual for this user. The rule for 7 days was tested only together with the model, so it is not used.

## New packages, only in the activity service

- `scikit-learn` 1.10.0 trains and runs the model.
- `numpy` 2.5.5 does the calculations. scikit-learn needs it too.
- `joblib` 1.6.0 saves and loads the model. scikit-learn needs it too.
- `psycopg` 3.3.11 connects to the database. The backend already uses it.

`scipy` and `threadpoolctl` are installed because scikit-learn needs them. Joblib files can run code
when they are opened. The hash check covers that. A format without code would need another package.

## A service of its own for the activity warnings

The backend can read every table, and scikit-learn brings a lot of code. In its own container, with a
small database role and no internet, a mistake there cannot reach files or keys. The app also keeps
working if it stops. The cost is one more container, with a limit of 384 MiB of memory.

## The recovery code can be skipped

Before, everybody had to type three groups of the code to finish the sign-up. This proved that the code was
written down, but it was tiring, and people without need for it could not go on. Now one button says that it is
saved, and another one skips it after a warning. The cost: more people may have no code when they forget their
password. A reminder and a new code from the Account page make up for a part of that.

The account is made on the server only when one of the buttons is pressed. So a closed page leaves no account
without a code that nobody has seen, and does not use up an invite. After a forgotten password there is no
skip button, because the old password and code must keep working until the new code is saved.

## Demo: a pretend server behind the real pages

The demo answers the website's own requests inside the page. So visitors use the real pages and the
real encryption, and the website needs no switches for a demo. The cost is a second, small version of
the server rules in TypeScript, which has to follow the backend.

## Demo: accounts and files stay in the browser

A demo that forgets everything after a reload cannot show sign-up, login and recovery. So it stores the same
encrypted records as the real server, in IndexedDB. The personal details are encrypted there with a key from
the user's master key, because other pages of the same GitHub account can read this storage. An own address
for the demo would solve that better, but it needs a paid domain or another account.

## Demo: `@digitaldefiance/reed-solomon-erasure.wasm`

`pyeclib` does not run in a browser. This package 1.0.5 is the WebAssembly build of a Rust library for
Reed-Solomon codes. It has an MIT licence, no dependencies, and loads nothing except its own file. The
other choices were from 2019 or GPL. It is young and little used, and I found no review of it. That is
acceptable here, because it only splits data that is already encrypted, and only in the demo. Our tests
rebuild files from all 10 choices of three pieces. The real website does not contain it.

## GitHub Actions run on Linux with the same containers

`scripts/check.ps1` needs Windows. The workflows start the same Compose files with plain commands, but
leave out the 400 MiB file, the steps with stopped nodes and the final activity test, because they are
slow or need much memory. The script on Windows stays the complete check.
