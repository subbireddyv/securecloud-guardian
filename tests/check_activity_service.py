"""Runs inside the live activity service and checks what it can reach."""

import os
import socket
from pathlib import Path

assert os.getuid() != 0, "the service must not run as root"
assert [p.name for p in Path("/secrets").iterdir()] == ["activity_password"], "other secrets"
password = Path("/secrets/activity_password").read_text()
assert password not in Path("/proc/self/environ").read_text(), "the password is in the environment"
for path in ("/secrets/probe", "/srv/model/activity.joblib", "/srv/app/model_hash.py"):
    try:
        open(path, "ab").close()
    except OSError:
        continue
    raise AssertionError(f"{path} is writable")

socket.setdefaulttimeout(3)
for host in ("backend", "auth", "web", "node1", "pypi.org"):
    try:
        socket.getaddrinfo(host, None)
    except OSError:
        continue
    raise AssertionError(f"the service can find {host} on its network")
try:
    socket.create_connection(("1.1.1.1", 443))
except OSError:
    pass
else:
    raise AssertionError("the service can reach the internet")
print("ok")
