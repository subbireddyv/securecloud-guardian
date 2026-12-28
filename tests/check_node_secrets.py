"""Runs inside a live storage node and checks which secrets it can reach."""

import os
import socket
from pathlib import Path

SECRET_NAMES = {
    "admin_password",
    "owner_password",
    "app_password",
    "activity_password",
    "opaque_setup",
    *(f"node{n}_token" for n in range(1, 6)),
}

assert os.getuid() != 0, "the node must not run as root"
assert [p.name for p in Path("/secrets").iterdir()] == ["node_token"], "unexpected secret files"

token = Path("/secrets/node_token").read_text()
assert token, "the node cannot read its own token"

found = []
for folder, folders, files in os.walk("/"):
    if folder == "/":
        folders[:] = [f for f in folders if f not in ("proc", "sys")]
    found += [os.path.join(folder, name) for name in files if name in SECRET_NAMES]
assert not found, f"other secrets are visible: {found}"

environment = Path("/proc/self/environ").read_text()
assert token not in environment, "the token is in the environment"
for word in ("PASSWORD", "OPAQUE", "TOKEN="):
    assert word not in environment.upper(), f"{word} is in the environment"

try:
    Path("/secrets/probe").write_text("x")
except OSError:
    pass
else:
    raise AssertionError("the secrets folder is writable")

for host in ("db", "auth", "activity"):
    try:
        socket.getaddrinfo(host, None)
    except OSError:
        continue
    raise AssertionError(f"the node can find {host} on its network")

print("ok")
