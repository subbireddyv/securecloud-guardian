from datetime import timedelta
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import URL

NODE_NAMES = ("node1", "node2", "node3", "node4", "node5")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="GUARDIAN_")

    secrets_dir: Path = Path("/secrets")
    database_host: str = "db"
    database_name: str = "guardian"
    auth_url: str = "http://auth:8000"
    check_timeout_seconds: float = 2.0

    # The address in the browser. Requests that change something must come from it.
    allowed_origin: str = "http://localhost:8090"

    login_limit: str = "10/minute"
    signup_limit: str = "10/minute"
    lookup_limit: str = "30/minute"
    recovery_limit: str = "10/minute"
    upload_limit: str = "60/minute"
    general_limit: str = "1200/minute"

    # For sign-ups without an invite, in the whole system.
    max_new_accounts_per_hour: int = 30
    max_waiting_accounts: int = 20

    invite_lifetime: timedelta = timedelta(days=7)
    # For an invite that an admin made on the website. It gives admin rights, so it is short.
    admin_invite_lifetime: timedelta = timedelta(hours=24)
    # The person saves the recovery code during this time.
    sign_up_state_seconds: float = 1800
    pending_account_lifetime: timedelta = timedelta(hours=1)
    session_lifetime: timedelta = timedelta(hours=8)
    upload_lifetime: timedelta = timedelta(hours=24)
    login_state_seconds: float = 60
    recovery_state_seconds: float = 600
    cleanup_interval_seconds: float = 60

    def read_secret(self, name: str) -> str:
        value = (self.secrets_dir / name).read_text(encoding="ascii").strip()
        if not value:
            raise ValueError(f"The secret file {name} is empty")
        return value

    def database_url(self, role: str, password_name: str) -> URL:
        return URL.create(
            "postgresql+psycopg",
            username=role,
            password=self.read_secret(password_name),
            host=self.database_host,
            database=self.database_name,
        )
