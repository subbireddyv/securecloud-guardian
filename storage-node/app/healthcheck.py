"""Container health check. It sends the node's own token, as the backend does."""

import urllib.request

from app.config import Settings

request = urllib.request.Request(
    "http://127.0.0.1:8000/health",
    headers={"Authorization": f"Bearer {Settings().read_token()}"},
)
# urlopen raises on an error status, which makes the health check fail.
urllib.request.urlopen(request, timeout=3).close()  # noqa: S310
