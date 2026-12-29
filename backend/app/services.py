import asyncio
from collections import Counter
from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from uuid import UUID

import httpx
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

from app.config import NODE_NAMES, Settings
from app.messages import LoginKind
from app.nodes import Nodes
from app.opaque import OpaqueClient
from app.single_use import SingleUseStore

# Each one holds a chunk and its five pieces, about 15 MB in total.
CHUNKS_AT_ONCE = 4
MAX_WAITING = 1000


@dataclass(frozen=True)
class LoginAttempt:
    state: str = field(repr=False)
    user_id: UUID | None
    record: str | None = field(repr=False)


@dataclass(frozen=True)
class RecoveryAttempt:
    user_id: UUID
    names: Mapping[LoginKind, str] = field(repr=False)
    proof_hash: bytes = field(repr=False)


@dataclass(frozen=True)
class SignUpAttempt:
    user_id: UUID
    names: Mapping[LoginKind, str] = field(repr=False)
    first_name: str = field(repr=False)
    last_name: str = field(repr=False)
    role: str
    invite_hash: bytes | None = field(repr=False)


@dataclass(frozen=True)
class PasswordChange:
    user_id: UUID
    record: str = field(repr=False)
    names: Mapping[LoginKind, str] = field(repr=False)


class Services:
    """Everything that a request can use. Create it inside a running event loop."""

    def __init__(
        self, settings: Settings, engine: AsyncEngine, nodes: Nodes, opaque: OpaqueClient
    ) -> None:
        self.settings = settings
        self.engine = engine
        self.nodes = nodes
        self.opaque = opaque
        self.logins = SingleUseStore[LoginAttempt](
            settings.login_state_seconds, MAX_WAITING, remember_unused=True
        )
        self.sign_ups = SingleUseStore[SignUpAttempt](settings.sign_up_state_seconds, MAX_WAITING)
        self.password_changes = SingleUseStore[PasswordChange](
            settings.login_state_seconds, MAX_WAITING
        )
        # The person saves the new recovery code during this time, so it is longer.
        self.recovery_code_changes = SingleUseStore[PasswordChange](
            settings.recovery_state_seconds, MAX_WAITING
        )
        # The new email address or phone number of somebody who has proved the password.
        self.contact_changes = SingleUseStore[PasswordChange](
            settings.login_state_seconds, MAX_WAITING
        )
        self.recoveries = SingleUseStore[RecoveryAttempt](
            settings.recovery_state_seconds, MAX_WAITING
        )
        self.chunk_slots = asyncio.Semaphore(CHUNKS_AT_ONCE)
        self.chunk_locks: dict[tuple[UUID, int], asyncio.Lock] = {}
        self.active_writes: Counter[UUID] = Counter()
        # When a user last started to download a file. Decides if a new audit entry is needed.
        self.recent_downloads: dict[tuple[UUID, UUID], float] = {}


@asynccontextmanager
async def open_services(settings: Settings) -> AsyncIterator[Services]:
    # Without hide_parameters, an SQL error in the log would show key records.
    engine = create_async_engine(
        settings.database_url("guardian_app", "app_password"), hide_parameters=True
    )
    timeout = httpx.Timeout(5, connect=2)
    async with httpx.AsyncClient(timeout=timeout, trust_env=False) as client:
        tokens = {name: settings.read_secret(f"{name}_token") for name in NODE_NAMES}
        try:
            yield Services(
                settings, engine, Nodes(client, tokens), OpaqueClient(client, settings.auth_url)
            )
        finally:
            await engine.dispose()
