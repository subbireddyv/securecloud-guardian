# SecureCloud Guardian

A file storage and sharing app that encrypts files in the browser and splits them over five storage
nodes, so the server never sees a readable file, a file name or a password.

![A file is encrypted in the browser and its pieces go to five storage nodes](docs/images/uploading.png)

**Live demo:** https://subbireddyv.github.io/securecloud-guardian/ It runs only in your browser, with a
simulated server. [How to use it](#the-online-demo)

**Read more:** [project document (Word)](docs/SecureCloud-Guardian-Project-Document.docx) · [presentation (PowerPoint)](docs/SecureCloud-Guardian-Presentation.pptx)

## Main features

- **Encrypted before upload.** File content, file names and folder names are locked in the browser.
- **Two nodes can fail.** Any three of the five pieces rebuild a file.
- **Files and folders.** Upload whole folders with subfolders, open them, search in all of them.
- **Private sharing.** The file key is locked for one person, and both can compare key fingerprints.
- **Login with user ID, email or phone number.** The password is never sent. An optional recovery
  code helps if it is forgotten.
- **Your account is yours.** Change your details and password, or delete the account with all files.
- **Admin pages** for users, invites, limits, the audit log and activity warnings. Admins cannot open files.
- Works with a keyboard, on phones, in dark and light mode, and without motion if you prefer that.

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

1. Your browser makes a new key for each file, encrypts the file and its name, and sends only the result.
2. The backend splits every encrypted part into five pieces and gives one to each node.
3. To open a file, the backend rebuilds the encrypted parts from any three pieces. Your browser checks and
   unlocks them.
4. Your keys are stored on the server too, but locked. Only your password or your recovery code opens them.

React and TypeScript, Python and FastAPI, PostgreSQL, Docker Compose. More in the [design](docs/design.md).

## Run it

The app runs on your own computer, in Docker. Docker gets everything else that the app needs.

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and
   [Git](https://git-scm.com/downloads). Start Docker Desktop and wait until it is running.

2. Open a terminal (on Windows: PowerShell) and get the project:

   ```powershell
   git clone https://github.com/subbireddyv/securecloud-guardian.git
   cd securecloud-guardian
   ```

   Without Git: on the GitHub page, choose **Code > Download ZIP**, unpack it, and open the terminal in
   the folder that has `compose.yaml` in it.

3. Start the app:

   ```powershell
   docker compose up --build -d --wait
   ```

   The first start takes longer, because it downloads and builds everything. It took about one minute on
   the test laptop. With slower internet it takes longer.

4. Open http://localhost:8090. Now make [the first admin](#the-first-admin) or
   [a normal account](#use-the-app).

5. Stop the app. Your files and accounts stay, and step 3 starts it again:

   ```powershell
   docker compose down
   ```

   `docker compose down -v` also **deletes all files, accounts and keys of the app**. You cannot undo this.

**Windows, Mac and Linux:** these steps were tested on Windows 11. The automatic checks on GitHub also build
and start the app on Ubuntu Linux. It was not tested on a Mac.

### The first admin

There is no default admin. The person who runs the server makes the first one:

1. This command prints an invite code. It works once, for seven days:

   ```powershell
   docker compose exec backend python -m app.cli invite-admin
   ```

2. On http://localhost:8090, choose **Create an account**, then **I have an invite code**, and paste the code.
3. Type a user ID, for example `admin`, and **choose your own strong password**. Email and phone can stay empty.
4. Save the recovery code, or skip it for now, and log in. The code is only for a forgotten password.

The invite code works once, for 7 days. **The code expires, the account does not.**

An admin account has no files. For your own files, make a second, normal account.

**To give another person admin access:** log in as an admin, open **Invites**, choose **Invite an admin** and type
your password. Send the code to that person in a private way. It works once, for 24 hours, and makes a new
admin account. The code expires, the account does not.

### If something goes wrong

**"failed to connect to the docker API"**: Docker is not running. Start Docker Desktop, wait until it is
running, and try again.

**"port is already allocated"** or another error about port 8090: another program uses this port. The first
command shows if it is a Docker container. On Windows, the second one shows the process ID of any program in
the last column:

```powershell
docker ps --filter publish=8090
netstat -ano | findstr :8090
```

Stop that program and start the app again. Or use another port, for example 8095: save this as
`compose.override.yaml` next to `compose.yaml`, start again, and open http://localhost:8095.

```yaml
services:
  web:
    ports: !override ["127.0.0.1:8095:8090"]
  backend:
    environment:
      GUARDIAN_ALLOWED_ORIGIN: http://localhost:8095
```

**A service is "unhealthy" or has stopped**: look at the list, then read the messages of that service, here
`node2`, and restart it:

```powershell
docker compose ps -a
docker compose logs --tail 50 node2
docker compose restart node2
```

`init`, `db-roles` and `migrate` should say `Exited (0)`. They only prepare the start.

**"Sign-up is by invite only"**: an admin has closed the sign-up. Ask for an invite code.

**The recovery code is lost, but you can still log in**: open **Account** and choose **Create a new code**. The
app cannot show the old code again, and the old code stops working.

**Nobody can log in as an admin any more**: make a new admin with the command from
[The first admin](#the-first-admin).

### Other commands

After a node was down, this makes missing pieces again:

```powershell
docker compose exec backend python -m app.cli repair
```

This runs all checks in a separate copy of the app, on Windows:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\check.ps1
```

## Use the app

**Create an account.** Choose **Create an account** and fill in every field, for example user ID `maya`, email
`maya@example.com` and phone `+1 202 555 0123`. The user ID cannot be changed later. Then you see a recovery
code, only once. Download or copy it and choose **I saved it**, or choose **Skip for now**. The code is only for
a forgotten password. You do not need it to log in.

**Log in** with your user ID, email or phone number, and your password. After a reload you log in again,
because the keys are only in the memory of the page.

**Upload.** On **My files**, click the box or drop files and folders on it. For a folder, the app first shows the
number of files and the size. Empty folders are skipped. Up to 2000 files at once are possible.

**Share.** Choose **Share** next to a file and type the user ID of the other person. Compare the fingerprint with
them by phone. Sharing is for single files, not for folders.

**Forgot the password?** Choose **Forgot your password?** on the login page and type the recovery code. You set a
new password and get a new code. Without password and code, nobody can open your files again.

**New recovery code.** Open **Account**, choose **Create a new code**, and type your password. The old code stops
working. Your files, shares and password stay the same. If you skipped the code, My files reminds you.

**Delete the account.** Open **Account**, choose **Delete my account**, and type your password. This deletes your
details, keys, shares and files for good. Nobody can use your user ID again. The audit log keeps only a random
number, without your name.

## The online demo

The [demo](https://subbireddyv.github.io/securecloud-guardian/) has the same pages, but no server.

- **Create an account** as described above, with made-up details. It stays in your browser after a reload.
- **Admin pages:** user ID `admin`, password `Demo@Cloud2026`. Everybody can use this login. It is **only for the
  online demo** and opens only sample data and accounts made in your own browser. It does not work in the
  real app, and visitors cannot change, disable or delete it.

| | Real app | Online demo |
|---|---|---|
| Server, database and nodes | In Docker | Simulated in the page |
| Accounts and files | On the server, for many people | Only in this browser |
| Size | 400 MiB for each file, 2 GiB for each user | 5 MB for each file, 25 MB for each user |
| Names, emails and phones | Admins can see them | Hidden from the admin, encrypted in the browser |
| Activity warnings | A service checks the activity | Made-up samples |
| Switch nodes off and look inside | With Docker commands | On the page Storage nodes |

Do not use private files or a password from another site there. [Why, and what is stored](docs/demo.md)

To run the demo on your own computer:

```powershell
docker compose -f compose.demo.yaml up --build -d --wait
```

Open http://localhost:8092/securecloud-guardian/. To stop it: `docker compose -f compose.demo.yaml down`

## Where the data is stored

Everything is in Docker volumes on your computer. "Table" means a table in the database, in the volume `db-data`.

| Data | Where | Encrypted? | Who can read it |
|---|---|---|---|
| File content | Volumes `node1-data` to `node5-data`, one piece on each | Yes, in the browser | You, and people you share with |
| File names | Table `files` | Yes, in the browser | You, and people you share with |
| Folder names | Table `files` | Yes, in the browser | Only you |
| First and last name | Table `user_details` | **No** | You, admins, and the person who runs the server |
| Email and phone number | Table `login_names` | **No** | You, admins, and the person who runs the server |
| User ID | Tables `users`, `login_names` | No | Everybody who knows it can find it |
| Your private key and file keys | Tables `users`, `file_keys` | Yes, in the browser | Only you |
| Password | **Nowhere.** Table `login_names` has an OPAQUE record, which cannot be turned back into it | | Nobody |
| Recovery code | Nowhere. Only a hash of a proof, in table `users` | | Only you, if you saved it |
| Audit log | Table `audit_log`. Random IDs, actions, times and sizes, no names | No | Admins, and the person who runs the server |
| Secrets of the services | Volumes that end with `-secrets` | No | The person who runs the server |

**The person who runs the server can read your name, email and phone number.** They cannot read your files.

### Look into the database

This opens the database in read-only mode:

```powershell
docker compose exec -e "PGOPTIONS=-c default_transaction_read_only=on" db psql -U postgres guardian
```

Then type, for example:

```sql
\dt

SELECT u.username, u.role, u.state, d.first_name, d.last_name, u.created_at
FROM users u LEFT JOIN user_details d ON d.user_id = u.id ORDER BY u.created_at;

SELECT f.id, u.username AS owner, f.size, f.state, f.created_at
FROM files f JOIN users u ON u.id = f.owner_id ORDER BY f.created_at DESC LIMIT 20;

SELECT occurred_at, action, actor_id, target_id, details
FROM audit_log ORDER BY id DESC LIMIT 20;

\q
```

`\dt` lists the tables and `\q` closes it. If a long result shows `:` or `(END)`, press `q`.

**Do not change rows by hand.** The tables, the pieces and the encrypted records belong together, and one wrong
change can make files or logins useless. The read-only mode protects from mistakes. It is not a lock, because
this database user could switch it off.

To list the pieces on a node, one folder for each file:

```powershell
docker compose exec node1 ls -lR /data/pieces
```

### Backup and restore

The database, the five nodes and the secrets belong together. A backup of only one part is useless. On
Windows, two scripts save and restore all of them. The app must be stopped for a moment:

```powershell
docker compose down
powershell -ExecutionPolicy Bypass -File .\scripts\backup.ps1 -Folder C:\backups
docker compose up --build -d --wait
```

Use a folder outside the project. **Keep the file in a safe place:** it holds the secrets, and names, emails and
phone numbers can be read in it. Deleted accounts and files are still in older backups.

To restore, for example on a new computer:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\restore.ps1 -File C:\backups\securecloud-guardian-DATE.tar
docker compose up --build -d --wait
```

The script stops if the app already has data, so it cannot overwrite anything. Use the same or a newer version of
the project than the one that made the backup. The complete check restores a backup into a separate copy
of the app and opens its files.

## Security in short

- **Files:** AES-256-GCM with a new key for each file. Changed, moved or missing parts are noticed.
- **Sharing:** HPKE (RFC 9180) locks the file key for the receiver and proves who sent it.
- **Login:** OPAQUE (RFC 9807). The server never gets the password or anything that unlocks the keys.
- **Recovery:** Shamir secret sharing. Any two of three shares open the account key.
- **Admins:** there is no default admin and no default password.
- **Website:** a strict Content-Security-Policy, with no outside scripts, fonts or images.
- **Libraries:** the cryptography comes from known libraries and the browser, not from this project.

The [threat model](docs/threat-model.md) lists the attacks, the defences, and what is not protected.

## Tests

**1014 tests passed** in the last full run ([counts](results/checks.txt)):

| Part | Tests |
|---|---|
| Backend, with a real database | 454 |
| Website and encryption | 166 |
| Encryption again and the demo's own server, in Chromium | 119 |
| Whole app in Chromium, also with stopped nodes, damaged pieces and a restored backup | 129 |
| Activity service | 82 |
| Storage node, login service | 42 |
| Demo pages in Chromium | 22 |

They include keyboard use, phone size and accessibility rules. A script also searches the database, the
logs and the nodes for passwords, keys and file names from the tests, and checks that names, emails and
phone numbers are only in the tables for them.

## Speed

Measured on one laptop. Browser, server and all nodes ran on it, so there was no real network. Medians:

| File | Lock and upload | Download and unlock |
|---|---|---|
| 1 MiB | 79 ms | 29 ms |
| 10 MiB | 241 ms | 174 ms |
| 100 MiB | 2.15 s | 1.67 s |
| 400 MiB | 9.00 s | 7.19 s |

With 10 users at once, each with 10 MiB, an upload took 1.73 s and a download 1.06 s. None of these 50
transfers failed. [All numbers, failures and how they were measured](docs/performance.md)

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
- Files can have up to 400 MiB. Edge on Windows sometimes lost larger ones before they were saved
  ([test](docs/design.md#large-files)).
- All five nodes run on one computer, so they are not a backup.
- Losing the password without a recovery code means losing the files. Nobody can reset a password.
- The app sends no email or SMS, so it does not check that an email or phone number is yours.
- Names, emails and phone numbers can be read by admins and by the person who runs the server.
- Folders cannot be renamed or moved.
- A person who had access may have kept a copy.
- Without HTTPS it works only on `localhost`. There is no setup for the internet.
- No outside security review has been done.

## Documents

[Design](docs/design.md) · [Threat model](docs/threat-model.md) · [Decisions](docs/decisions.md) ·
[Demo](docs/demo.md) · [Activity warnings](docs/activity-warnings.md) · [Performance](docs/performance.md)

Related paper (2024): https://doi.org/10.32628/IJSRSET24116162

## Licence

[MIT](LICENSE). Parts from others are listed in [THIRD_PARTY_LICENSES](THIRD_PARTY_LICENSES).
