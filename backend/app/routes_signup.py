"""Creating an account, with an invite or, if an admin allows it, without one."""

import hashlib
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from app.access import ServicesDep, hash_token, limited
from app.app_settings import read_settings
from app.audit import audit
from app.errors import ApiError
from app.messages import (
    ActivationProof,
    Email,
    EncryptedRecord,
    Hash,
    LoginKind,
    Message,
    NewLogins,
    PersonName,
    Phone,
    PublicKey,
    RegistrationRequests,
    Share,
    Token,
    Username,
)
from app.registration import add_logins, check_names_are_free, registration_responses
from app.services import Services, SignUpAttempt
from app.single_use import StoreFullError

router = APIRouter(prefix="/api")


class SignUpMode(Message):
    open: bool


@router.get("/signup")
async def read_sign_up_mode(services: ServicesDep) -> SignUpMode:
    async with services.engine.connect() as connection:
        return SignUpMode(open=(await read_settings(connection)).open_sign_up)


class SignUpStart(Message):
    invite_token: Token | None = None
    username: Username
    first_name: PersonName
    last_name: PersonName
    # Only an admin account can leave these out.
    email: Email | None = None
    phone: Phone | None = None
    registration_requests: RegistrationRequests

    def names(self) -> dict[LoginKind, str]:
        names: dict[LoginKind, str] = {"username": self.username}
        if self.email:
            names["email"] = self.email
        if self.phone:
            names["phone"] = self.phone
        return names


class SignUpStarted(Message):
    sign_up_token: str
    user_id: UUID
    username: str
    registration_responses: dict[LoginKind, str]


async def _plan_account(connection: AsyncConnection, body: SignUpStart) -> SignUpAttempt:
    names, first_name, last_name = body.names(), body.first_name, body.last_name
    if body.invite_token is None:
        if not (await read_settings(connection)).open_sign_up:
            raise ApiError(403, "invite_needed")
        # Without an invite, the role is always "user".
        return SignUpAttempt(uuid4(), names, first_name, last_name, "user", None)
    invite = (
        await connection.execute(
            text("""
                SELECT user_id, role FROM invites
                WHERE token_hash = :token AND used_at IS NULL AND expires_at > now()
            """),
            {"token": hash_token(body.invite_token)},
        )
    ).one_or_none()
    if invite is None:
        raise ApiError(403, "invite_not_valid")
    return SignUpAttempt(
        invite.user_id, names, first_name, last_name, invite.role, hash_token(body.invite_token)
    )


@router.post("/signup/start", dependencies=[Depends(limited("signup"))])
async def start_sign_up(body: SignUpStart, services: ServicesDep) -> SignUpStarted:
    async with services.engine.connect() as connection:
        attempt = await _plan_account(connection, body)
        if attempt.role != "admin" and not (body.email and body.phone):
            raise ApiError(400, "contact_needed")
        await check_names_are_free(services, connection, attempt.names)
    responses = await registration_responses(services, attempt.names, body.registration_requests)
    try:
        token = services.sign_ups.add(attempt)
    except StoreFullError:
        raise ApiError(429, "too_many_requests") from None
    return SignUpStarted(
        sign_up_token=token,
        user_id=attempt.user_id,
        username=body.username,
        registration_responses=responses,
    )


class SignUpFinish(Message):
    sign_up_token: Token
    logins: NewLogins
    public_key: PublicKey
    encrypted_private_key: EncryptedRecord
    share2: Share
    recovery_proof_hash: Hash


async def _use_invite(connection: AsyncConnection, invite_hash: bytes) -> None:
    # One statement checks and uses the invite, so two requests cannot both succeed.
    used = await connection.scalar(
        text("""
            UPDATE invites SET used_at = now()
            WHERE token_hash = :token AND used_at IS NULL AND expires_at > now()
            RETURNING 1
        """),
        {"token": invite_hash},
    )
    if not used:
        raise ApiError(403, "invite_not_valid")


async def _check_open_sign_up(connection: AsyncConnection, services: Services) -> None:
    # The lock makes sign-ups wait for each other, so together they cannot pass the limits.
    if not (await read_settings(connection, lock=True)).open_sign_up:
        raise ApiError(403, "invite_needed")
    counts = (
        await connection.execute(
            text("""
                SELECT count(*) FILTER (WHERE created_at > now() - interval '1 hour') AS new,
                    count(*) FILTER (WHERE state = 'pending') AS waiting
                FROM users
            """)
        )
    ).one()
    if (
        counts.new >= services.settings.max_new_accounts_per_hour
        or counts.waiting >= services.settings.max_waiting_accounts
    ):
        raise ApiError(429, "too_many_new_accounts")


@router.post("/signup/finish", status_code=204)
async def finish_sign_up(body: SignUpFinish, services: ServicesDep) -> None:
    attempt = services.sign_ups.take(body.sign_up_token)
    if attempt is None:
        raise ApiError(403, "sign_up_expired")
    async with services.engine.begin() as connection:
        if attempt.invite_hash:
            await _use_invite(connection, attempt.invite_hash)
        else:
            await _check_open_sign_up(connection, services)
        # Somebody else can take a name since the first step. The database lets only one in.
        await check_names_are_free(services, connection, attempt.names)
        added = await connection.scalar(
            text("""
                INSERT INTO users (id, username, role, public_key, encrypted_private_key,
                    share2, recovery_proof_hash)
                VALUES (:id, :username, :role, :public_key, :encrypted_private_key,
                    :share2, :recovery_proof_hash)
                ON CONFLICT (username) DO NOTHING RETURNING 1
            """),
            {
                "id": attempt.user_id,
                "username": attempt.names["username"],
                "role": attempt.role,
                "public_key": body.public_key,
                "encrypted_private_key": body.encrypted_private_key,
                "share2": body.share2,
                "recovery_proof_hash": body.recovery_proof_hash,
            },
        )
        if not added:
            raise ApiError(409, "username_taken")
        await add_logins(connection, attempt.user_id, attempt.names, body.logins)
        await connection.execute(
            text("INSERT INTO user_details VALUES (:id, :first_name, :last_name)"),
            {
                "id": attempt.user_id,
                "first_name": attempt.first_name,
                "last_name": attempt.last_name,
            },
        )
        details: dict[str, str | int] = {"invited": "yes" if attempt.invite_hash else "no"}
        await audit(
            connection,
            "user.signed_up",
            actor=attempt.user_id,
            target=attempt.user_id,
            details=details,
        )


@router.post("/signup/activate", status_code=204)
async def activate(body: ActivationProof, services: ServicesDep) -> None:
    async with services.engine.begin() as connection:
        user_id = await connection.scalar(
            text("""
                UPDATE users SET state = 'active', recovery_code_saved = :code_saved
                WHERE username = :username AND state = 'pending'
                    AND recovery_proof_hash = :proof_hash
                RETURNING id
            """),
            {
                "username": body.username,
                "proof_hash": hashlib.sha256(body.recovery_proof).digest(),
                "code_saved": body.code_saved,
            },
        )
        if user_id is None:
            raise ApiError(401, "activation_failed")
        await audit(connection, "user.activated", actor=user_id, target=user_id)
