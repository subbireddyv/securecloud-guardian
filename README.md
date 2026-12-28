# SecureCloud Guardian

A file storage and sharing app that encrypts files in the browser and splits them over five storage
nodes, so the server never sees a readable file, a file name or a password.

![A file is encrypted in the browser and its pieces go to five storage nodes](docs/images/uploading.png)

**Live demo:** *link follows*. It runs only in your browser, with a simulated server.
[What is real in the demo](docs/demo.md)

## Main features

- **Encrypted before upload.** File content and file names are locked in the browser.
- **Two nodes can fail.** Any three of the five pieces rebuild a file.
- **Private sharing.** The file key is locked for one person, and both can compare key fingerprints.
- **Password login without sending the password**, and a recovery code if it is forgotten.
- **Admin pages** for users, limits, the audit log and activity warnings. Admins cannot open files.
- Works with a keyboard, on phones, and in dark and light mode.

## How it works

```mermaid
flowchart LR
  B["Browser<br/>encrypts and decrypts"] -->|encrypted parts| W["nginx<br/>website"]
  W --> S["Backend, FastAPI<br/>access rules, splits files"]
  S --> N["Five storage nodes<br/>one piece each"]
  S --> D[("PostgreSQL<br/>locked keys, piece hashes, audit log")]
  S --> A["Login service, Node.js<br/>OPAQUE"]
  D --> M["Activity service<br/>rules and a model"]
```

React and TypeScript, Python and FastAPI, PostgreSQL, Docker Compose. More in the [design](docs/design.md).

## Security in short

- **Files:** AES-256-GCM with a new key for each file. Changed, moved or missing parts are noticed.
- **Sharing:** HPKE (RFC 9180) locks the file key for the receiver and proves who sent it.
- **Login:** OPAQUE (RFC 9807). The server never gets the password or anything that unlocks the keys.
- **Recovery:** Shamir secret sharing. Any two of three shares open the account key.
- **Website:** a strict Content-Security-Policy, with no outside scripts, fonts or images.
- **Libraries:** the cryptography comes from known libraries and the browser, not from this project.

The [threat model](docs/threat-model.md) lists the attacks, the defences, and what is not protected.

## Tests

**849 tests passed** in the last full run ([counts](results/checks.txt)):

| Part | Tests |
|---|---|
| Backend, with a real database | 366 |
| Website and encryption | 155 |
| Encryption again and the demo's splitting, in Chromium | 110 |
| Whole app in Chromium, also with stopped nodes and damaged pieces | 82 |
| Activity service | 82 |
| Storage node, login service | 41 |
| Demo pages in Chromium | 13 |

They include keyboard use, phone size and accessibility rules. A script also searches the database, the
logs and the nodes for passwords, keys and file names from the tests.

## Speed

Measured on one laptop. Browser, server and all nodes ran on it, so there was no real network. Medians:

| File | Lock and upload | Download and unlock |
|---|---|---|
| 1 MiB | 190 ms | 33 ms |
| 10 MiB | 1.43 s | 206 ms |
| 100 MiB | 14.87 s | 2.15 s |
| 512 MiB | 78.91 s | 11.74 s |

**These upload times are too high.** The test tool slowed uploads down. In a normal browser on the same
laptop, 100 MiB took 2.12 s to upload and 1.54 s to download.

With 10 users at once, **3 of 50 transfers failed** because browser tabs crashed. In a repeat, none of 50
failed. The cause is not proven. [All numbers and how they were measured](docs/performance.md)

## Activity warnings

Simple rules warn the admin about unusual activity, for example many downloads in 10 minutes. A machine
learning model (Isolation Forest) gives a second opinion. Tested once, on **simulated activity** with 560
attacks:

| | Rules | Model | Both |
|---|---|---|---|
| Attacks found, not counting hits by chance | 191 of 560 | 188 of 560 | 200 of 560 |
| Warnings that were right | 25.8% | 23.5% | 23.8% |
| False warnings per 100 users per day | 0.9961 | 0.9463 | 1.2928 |

**The rules were as good as or better than the model overall**, and using both was not better by the
standard that was fixed before the test. So only the rules start a warning. Most slow attacks and
activity at odd hours were missed. [Details and all results](docs/activity-warnings.md)

## Known limits

- Whoever controls the server could send changed website code that steals keys.
- All five nodes run on one computer, so they are not a backup.
- Losing both the password and the recovery code means losing the files.
- A person who had access may have kept a copy.
- Without HTTPS it works only on `localhost`. There is no setup for the internet.
- No outside security review has been done.

## Run it

You need Windows and [Docker Desktop](https://www.docker.com/products/docker-desktop/). In PowerShell, in
the folder of the project:

```powershell
docker compose up --build -d --wait
start http://localhost:8090
```

Create an account on the page. To become an admin, sign up with the invite code from this command:

```powershell
docker compose exec backend python -m app.cli invite-admin
```

Stop it and keep the data:

```powershell
docker compose down
```

Adding `-v` to the last command also deletes all files, accounts and secrets.

After a node was down, `docker compose exec backend python -m app.cli repair` makes missing pieces again.

To run all checks in a separate copy of the app:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\check.ps1
```

## Documents

[Design](docs/design.md) · [Threat model](docs/threat-model.md) · [Decisions](docs/decisions.md) ·
[Demo](docs/demo.md) · [Activity warnings](docs/activity-warnings.md) · [Performance](docs/performance.md)

Related paper (2024): https://doi.org/10.32628/IJSRSET24116162

## Licence

[MIT](LICENSE). Parts from others are listed in [THIRD_PARTY_LICENSES](THIRD_PARTY_LICENSES).
