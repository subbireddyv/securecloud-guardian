from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="NODE_")

    data_dir: Path = Path("/data")
    token_file: Path = Path("/secrets/node_token")
    min_free_bytes: int = 100 * 1024 * 1024

    def read_token(self) -> str:
        token = self.token_file.read_text(encoding="ascii").strip()
        if not token:
            raise ValueError("The node token file is empty")
        return token
