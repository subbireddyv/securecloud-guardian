"""Looks for secrets in the database, the logs and the nodes.

Input: a database dump and all logs on stdin, node data in /nodes, and the secrets that
the browser tests used in /state/state.json.
"""

import base64
import json
import re
import sys
from pathlib import Path

state = json.loads(Path("/state/state.json").read_text())


def binary(name: str) -> bytes:
    text = state[name]
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def forms(secret: bytes) -> list[bytes]:
    """The secret as raw bytes, hex and Base64, also when it is inside a longer value."""
    found = [secret, secret.hex().encode(), secret.hex().upper().encode()]
    for shift in range(3):
        encoded = base64.b64encode(bytes(shift) + secret).rstrip(b"=")
        # Drop the characters that also depend on the neighbouring bytes.
        middle = encoded[-(-shift * 4 // 3) if shift else 0 : -1]
        found += [middle, middle.translate(bytes.maketrans(b"+/", b"-_"))]
    return found


secrets = {name: state[name].encode() for name in (
    "password", "oldPassword", "adminPassword", "recoveryCode", "newRecoveryCode",
    "fileName", "marker", "storyPassword", "storyNewPassword", "storyLaterPassword",
    "storyOldCode", "storyNewCode", "storyFileName", "unknownName", "invite",
    "warningsPassword", "accountsPassword", "accountsNewPassword", "deletedUsername",
    "deletedFirstName", "deletedLastName", "deletedEmail", "adminInvite",
    "secondAdminPassword", "foldersPassword", "folderName", "innerFolderName",
    "skippedCode", "accountPageCode", "accountPagePassword", "adminPageCode",
)}
for name in (
    "recoveryCode", "newRecoveryCode", "storyOldCode", "storyNewCode",
    "skippedCode", "accountPageCode", "adminPageCode",
):
    plain = secrets[name].replace(b"-", b"")
    secrets[f"{name} without dashes"] = plain
    code = base64.b32decode(plain + b"=" * (-len(plain) % 8))
    secrets[f"{name} share"] = code[1:33]
secrets["fileKey"] = binary("fileKey")

dump_and_logs = sys.stdin.buffer.read()
pieces = [path.read_bytes() for path in Path("/nodes").rglob("*") if path.is_file()]
names = "\n".join(str(path) for path in Path("/nodes").rglob("*")).encode()

# These must be found. Otherwise the search itself does not work.
assert b"test-admin" in dump_and_logs, "the database dump is missing"
assert binary("wrappedKey").hex().encode() in dump_and_logs, "binary columns are not found"
assert re.search(rb"Uvicorn running", dump_and_logs), "the logs are missing"
assert any(binary("chunkStart") in piece for piece in pieces), "the node data is missing"

# Names, email addresses and phone numbers may be in the tables of the users, and nowhere else.
dump, _, logs = dump_and_logs.partition(b"-- PostgreSQL database dump complete")
audit_log = re.search(rb"\nCOPY public\.audit_log .*?\n\\\.\n", dump, re.DOTALL)
personal = {name: state[name].encode() for name in ("keptEmail", "keptPhone")}
assert audit_log and b"account.deleted" in audit_log[0], "the audit log is missing"
assert re.search(rb"Uvicorn running", logs), "the dump and the logs are not told apart"
for name, value in personal.items():
    assert value in dump, f"{name} is not found where it belongs"

leaks = [
    f"{name} in {place}"
    for name, secret in secrets.items()
    for form in forms(secret)
    for place, data in (("database or logs", [dump_and_logs]), ("nodes", [*pieces, names]))
    if any(form in item for item in data)
]
leaks += [
    f"{name} in {place}"
    for name, value in personal.items()
    for place, data in (("the audit log", audit_log[0]), ("logs", logs), ("nodes", b"".join(pieces)))
    if value in data
]
if leaks:
    sys.exit("LEAK: " + ", ".join(sorted(set(leaks))))
print(f"ok: {len(secrets)} secrets, {len(pieces)} pieces, {len(dump_and_logs)} bytes searched")
