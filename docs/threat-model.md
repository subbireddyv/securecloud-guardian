# Threat model

This describes the finished design. The **Test** column says when each defence is
tested. A defence marked with a later phase is not built or not fully tested yet.

## What is protected

- The content, names, types and folders of files
- The names, email addresses and phone numbers of users, against other users and outsiders
- Passwords, private keys, master keys and file keys
- Who may download a file
- Files when up to two storage nodes are lost or damaged
- The audit log, against changes made through the app

## Who might attack

| Attacker | Can do |
|---|---|
| Outsider | Send any request to the website |
| User | Use their own account in any way |
| Removed receiver | Everything they saved while they had access |
| Node thief | Read and change everything on one or more nodes |
| Database thief | Read a copy of PostgreSQL, but no secrets volumes |
| Curious operator | Read all server data, but does not change the code |
| Hostile operator | Change server data, replies and website code |

## Defences

| Attack | Defence | Test |
|---|---|---|
| Read data stolen from nodes | Files are encrypted in the browser | Phase 5 |
| Lose or damage up to two nodes | Any 3 of 5 pieces rebuild a chunk; each piece has a hash | Phases 2 and 5 |
| Change, move or remove a chunk | Chunk number, total and file ID are part of each AES-GCM check | Phase 2 |
| Reuse a nonce through a retry or rename | Retries send the same bytes; details cannot change | Phase 2 |
| Guess passwords from a stolen database | OPAQUE's setup is not in the database | Phase 3 |
| Reuse a captured login message | Login state works once and expires after 60 seconds | Phase 3 |
| Find valid user IDs, emails or phones through login or recovery | The typed name is the OPAQUE identifier, and every failure gets the same reply | Phase 3 |
| Find which user ID belongs to an email or phone | Each has its own OPAQUE record. The user ID is given out only after the password or the recovery code | Phase 4 |
| Send requests from another program on localhost | Origin check on every request that changes something | Phase 3 |
| Avoid request limits with a false address header | nginx overwrites the header | Phase 3 |
| Use up the disk | Storage limit per user and for the whole system, exact chunk sizes, expired uploads are removed | Phases 3 and 4 |
| Leave a half-written piece after a crash | Pieces get their final name only when complete | Phase 3 |
| Move a wrapped key to another file or user | File, sender and receiver IDs are in the HPKE info | Phase 2 |
| Replace a file's content, as a receiver who knows the file key and controls the server | The file hash is in the HPKE info, and the browser recalculates it | Phase 2 |
| Pretend that a file came from someone else | HPKE auth mode uses the sender's private key | Phase 2 |
| Swap a receiver's public key | Fingerprints and an encrypted known-keys list. A changed key stops sharing | Phase 4 |
| Become an admin through sign-up | Sign-up always creates the role `user`. An admin account needs a code from an admin or from a command on the server | Phase 4 |
| Make another admin from an open page of an admin | It needs the admin's password again, the code works once within 24 hours, and the audit log records it | Phase 4 |
| Use the public login of the online demo in the real app | There is no default account, and the password rule refuses that password | Phase 4 |
| Read the personal details of others | Only the person and admins get them from the server, checked on every request | Phase 4 |
| Find personal details in logs or the audit log | The audit log holds random IDs only, and database errors do not repeat values. A test searches for them | Phase 4 |
| Delete an account from an open page | It needs the password and a confirmation | Phase 4 |
| Take the user ID of a deleted account to look like its owner | It can never be used again. Only a keyed hash of it is kept | Phase 4 |
| Trick a computer with a folder name such as `..` | Such names are refused before the upload and after decryption | Phase 4 |
| Move a file into another folder, as the server | The folder is encrypted together with the file ID | Phase 4 |
| Fill the system with new accounts | Limits on new and waiting accounts, and an admin can switch to invite only | Phase 4 |
| Collect the names of all users | A person is found only by exact name, with a rate limit. Only admins see a list | Phase 4 |
| Lock everybody out of the admin pages | One active admin always remains | Phase 4 |
| Take over an account through an open session | A new password, email or phone needs the current password | Phase 4 |
| See files after a logout, in the page or with Back | Logout and expiry stop transfers and remove keys and names from the page | Phase 4 |
| Find a password in the audit log | A name typed for an unknown user is never recorded | Phase 4 |
| Download after access is removed | Access is checked on every request | Phase 5 |
| Replay an upload | Upload IDs work once | Phase 5 |
| Send too many requests | Rate limits on login, recovery and uploads | Phase 5 |
| Use an admin account to read files | Admins never receive a wrapped file key | Phase 3 |
| Run injected scripts | Strict Content-Security-Policy | Phase 1 |
| Change or remove audit entries through the backend | Its database role can only add and read them | Phase 1 |
| Use a stolen account in an unusual way | Activity warnings for the admin. They miss many attacks, see below | Phase 4, on simulated activity |
| Read files, names or keys through a hacked activity service | Its database role reads only four columns, and its network has only the database | Phase 4 |
| Run code through a changed model file | The SHA-256 is checked before the file is opened | Phase 4 |
| See or close activity warnings as a normal user | The server checks the role | Phase 4 |
| Read other secrets from a hacked node | One read-only secrets volume per service, separate networks | Phase 1 |

## What the app does NOT protect against

**A server that sends bad JavaScript.** The browser runs the code that the server
sends. Whoever controls the server can send code that steals passwords, keys and
files. This is the largest limit of the design. It includes an admin who also runs
the server.

**Weak passwords, if the whole server is stolen.** The database together with the
OPAQUE setup lets an attacker guess passwords offline. Argon2id makes each guess
slower but does not save a weak password. The password rule helps, but it runs only in the
browser. The server never sees a password and cannot enforce the rule.

**A receiver who already had access.** They may have saved the file or its key.
Removing them only stops new downloads. To shut them out of future copies, upload
the file again with a new key.

**A swapped public key that nobody checks.** On first use, the app cannot know if
the server sent the right key. The defence works only if people compare
fingerprints outside the app.

**An old known-keys list.** The server cannot read or edit the list, but it can
return an older version. Keys remembered since then would be missing, so a warning
might not appear. Comparing fingerprints again is the defence.

**A stolen private key.** Whoever has a user's private key can read their files. In
HPKE auth mode they can also make a share to that user look like it came from
someone else, with content they chose.

**Old recovery codes with old backups.** Recovery and a new code from the Account page make new shares of
the same master key. The app then refuses the old code. But an old code and an old copy of share 2 still
rebuild the master key. If somebody else has your old code and may also have a copy of the database, make a
new account and upload the files again.

**Loss of the computer or the database.** All five nodes run on one computer, so
they show the method but do not survive losing it. PostgreSQL is a single copy.
Losing it loses every wrapped key, and so every file.

**Loss of the password without a recovery code.** Nobody can restore the files. The code can be skipped, so
this can happen more easily. The app warns before that, reminds the person after each login, and lets them
make a code later. The server and the admins cannot reset a password.

**A code that was not really saved.** The app no longer checks this by asking for parts of the code. It
believes the button **I saved it**. A new code can be made at any time with the password.

**Who skipped the code.** The server stores this for each account. Whoever can read the database can see it.
It does not help to open the account. The code itself never reaches the server.

**An open page without the person.** Somebody at an open session cannot make a new code, because this needs
the password.

**Personal details, against the person who runs the server.** Names, email addresses and phone
numbers are not encrypted in the database, because an admin must be able to see them. Whoever runs the
server or steals a copy of the database can read them, and so can every admin. Backups hold them too, also
after an account was deleted.

**Email addresses and phone numbers of somebody else.** The app sends no messages, so it cannot check them.
Somebody can sign up with an address that is not theirs. The real owner then cannot use it in this app.
An admin can only disable that account. Do not trust these details as proof of who somebody is.

**An admin who invites a friend.** Every admin can make more admins. If an admin is disabled later, the
accounts that they invited stay. A code that is not used yet can be removed on the page Invites.

**Visible information.** The server sees user IDs, file sizes, times, whether a file is in a folder,
and who shares with whom. The activity warnings use this information, so they need no new data.

**An attacker who goes slowly.** The activity warnings start with fixed limits, which anybody can
read in the code. Somebody who copies a few files a day stays below them. In the tests with simulated
users, most slow copying, most slow password guessing and almost all activity at odd hours were
missed. The results are in
[Activity warnings](activity-warnings.md). No warning does not mean that an account is safe.

**Other gaps in the activity warnings.** The model does not check new users, only the rules do. Most
warnings in the tests were false, so an admin may stop reading them. Somebody can cause false warnings about another user by
typing wrong passwords for that name. An admin can close a warning about themselves, but the audit
log records it. If the service is stopped, there are no warnings, and the page says so.

**A hacked activity service.** It can write false warnings, raise or lower open ones, or write none at
all. The page shows its text
as plain text. It also sees when each user ID is active and how much data it moves.

**A changed audit log.** The database owner or administrator can still edit it.

**The user's device.** Malware, a harmful browser extension or an unlocked screen
can expose files and keys.

**Large attacks on availability.** Rate limits stop simple floods only. They are
kept in memory and reset when the backend restarts. nginx takes at most 16 chunks at once, so many large
requests cannot use up its memory. But somebody who holds all 16 places, even without a login, blocks
uploads and downloads for everybody else.

**Blocking open sign-up.** Somebody can use up the limit on new or waiting accounts. Nobody
else can then sign up without an invite for up to an hour. They can also use up the total
space with many accounts. An admin can switch to invite only, disable accounts and lower
the limits. Invites still work.

**Keys in the memory of the browser after logout.** The page drops them, but JavaScript
cannot overwrite memory for certain.

**Future quantum computers.** The P-256 key wrapping is not safe against them. Data
saved today could be opened later.

**Other programs on this computer.** Browsers send a `localhost` cookie to every port.
Another web server on `localhost` could read the session cookie if you open its page.
It could then act as you, but the cookie does not open any key.

**Names of accounts.** Sign-up shows if a user ID, email or phone is taken, because two people cannot have the
same one. With open sign-up, anyone can test names this way, 10 per minute and address. Any
user can also look up an exact name. Login and recovery do not show it. The app
treats a user ID as public, so it should not contain anything private. For an email address or a phone
number, this means that somebody can find out if it has an account here.

**A file name shown before the download.** The browser checks the name against the
sender's hash only when the whole file has arrived. Before that, a receiver who also
controls the server could show a wrong name.

**A disabled user's files.** Receivers keep access to files that were shared earlier.

**Use without HTTPS on other devices.** The app listens only on this computer. Any
other setup needs HTTPS.

**The online demo.** It is not a safe place for files. The server is in the page, the data is stored in the
visitor's browser, and other project pages of the same GitHub account could read that. It is described in
[The browser demo](demo.md).

## What Shamir sharing adds

One server holds both share 2 and encrypted share 1, so this is not three separate
key holders. Its value is that a user can recover without the server learning the
master key.
