# SecureCloud Guardian

A file storage and sharing app that encrypts files in the browser. The server
stores encrypted pieces on five storage nodes and never receives a password, a
readable file or an unwrapped key.

Related paper (2024): https://doi.org/10.32628/IJSRSET24116162

## Status

The project is being built in phases. The services start and report their health.
The code for encryption, key sharing, recovery and splitting files is written and
tested, but the app does not use it yet. **Accounts, uploads and sharing do not work
yet.** The documents below describe the full design.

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

## Run the checks

The app must be running first.

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\check.ps1
```

## Documents

- [Design](docs/design.md)
- [Threat model](docs/threat-model.md), including what the app does not protect against
- [Decisions](docs/decisions.md)
