"""The settings that an admin can change while the app runs."""

from dataclasses import dataclass

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection


@dataclass(frozen=True)
class AppSettings:
    open_sign_up: bool
    user_storage_limit: int
    total_storage_limit: int


async def read_settings(connection: AsyncConnection, *, lock: bool = False) -> AppSettings:
    """With the lock, checks against a total for the whole system run one after the other."""
    query = "SELECT open_sign_up, user_storage_limit, total_storage_limit FROM app_settings"
    row = (await connection.execute(text(query + (" FOR UPDATE" if lock else "")))).one()
    return AppSettings(**row._mapping)
