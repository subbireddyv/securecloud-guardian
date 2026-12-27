import httpx
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import NODE_NAMES, Settings
from app.health import Check, database_check, http_check
from app.main import create_app

settings = Settings()
engine = create_async_engine(settings.database_url("guardian_app", "app_password"))
http_client = httpx.AsyncClient(timeout=settings.check_timeout_seconds, trust_env=False)

checks: dict[str, Check] = {
    "database": database_check(engine),
    "auth": http_check(http_client, f"{settings.auth_url}/health"),
}
for node in NODE_NAMES:
    checks[node] = http_check(
        http_client, f"http://{node}:8000/health", settings.read_secret(f"{node}_token")
    )

app = create_app(checks, settings.check_timeout_seconds)
