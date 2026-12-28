# SecureCloud Guardian

A file storage and sharing app that encrypts files in the browser. The server
stores encrypted pieces on five storage nodes and never receives a password, a
readable file or an unwrapped key.

Related paper (2024): https://doi.org/10.32628/IJSRSET24116162

## Status

The project is being built in phases. You can log in, upload, download and delete files
in the browser. Sign-up, recovery, sharing and the admin tasks work in the API, but
**they have no web pages yet**. The documents below describe the full design.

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

Accounts are by invite only. This prints an invite for the first admin. It works once:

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
- [Decisions](docs/decisions.md)
- [Third-party licences](THIRD_PARTY_LICENSES)
