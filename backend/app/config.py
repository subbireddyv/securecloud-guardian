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
