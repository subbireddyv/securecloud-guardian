# SecureCloud Guardian

A file storage and sharing app that encrypts files in the browser. The server
stores encrypted pieces on five storage nodes and never receives a password, a
readable file or an unwrapped key.

Related paper (2024): https://doi.org/10.32628/IJSRSET24116162

## Status

The project is being built in phases. In the browser you can create an account, upload,
download, share and delete files, and recover a forgotten password with a recovery code.
Admins manage users, invites, limits and the audit log, but cannot open files. Simple
rules warn them about unusual account activity, and a machine learning model gives a second
opinion. This was tested on simulated activity only, and the model did not make the rules better.
A separate
set of attack tests is not done yet.

## Run it

You need Windows with Docker Desktop.

```powershell
docker compose up --build -d --wait
start http://localhost:8090
```

Stop it and keep the data:

```powershell
docker compose down
```

Adding `-v` to that command also deletes all data and secrets.

Anyone who can open the website can create an account. An admin can change this to invite
only. Nobody becomes an admin through sign-up. This prints an invite for an admin, which
works once:

```powershell
docker compose exec backend python -m app.cli invite-admin
```

After a storage node was down or lost data, check every piece and rebuild the bad ones:

```powershell
docker compose exec backend python -m app.cli repair
```

## Run the checks

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\check.ps1
```

This starts a second copy of the app with its own data, runs all tests there and
removes the copy. Your own files and accounts are not touched. With `-SaveMemory`, it
also writes the memory use of each container to `results/`.

## Documents

- [Design](docs/design.md)
- [Threat model](docs/threat-model.md), including what the app does not protect against
- [Activity warnings](docs/activity-warnings.md), with the test results and how to repeat them
- [Performance](docs/performance.md), measured on one computer
- [Decisions](docs/decisions.md)
- [Third-party licences](THIRD_PARTY_LICENSES)
