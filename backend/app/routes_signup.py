"""Creating an account, with an invite or, if an admin allows it, without one."""

import hashlib
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncConnection

from app.access import ServicesDep, hash_token, limited
from app.app_settings import read_settings
from app.audit import audit
from app.errors import ApiError
from app.messages import (
    EncryptedRecord,
    Hash,
    Message,
    OpaqueText,
    PublicKey,
    RecoveryProof,
    Share,
    Token,
    Username,
)
from app.registration import registration_response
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
    registration_request: OpaqueText


class SignUpStarted(Message):
    sign_up_token: str
    user_id: UUID
    username: str
    registration_response: str


async def _plan_account(
    connection: AsyncConnection, username: str, invite_token: str | None
) -> SignUpAttempt:
    if invite_token is None:
        if not (await read_settings(connection)).open_sign_up:
            raise ApiError(403, "invite_needed")
        # Without an invite, the role is always "user".
        return SignUpAttempt(uuid4(), username, "user", None)
    invite = (
        await connection.execute(
            text("""
                SELECT user_id, role FROM invites
                WHERE token_hash = :token AND used_at IS NULL AND expires_at > now()
            """),
            {"token": hash_token(invite_token)},
        )
    ).one_or_none()
    if invite is None:
        raise ApiError(403, "invite_not_valid")
    return SignUpAttempt(invite.user_id, username, invite.role, hash_token(invite_token))


@router.post("/signup/start", dependencies=[Depends(limited("signup"))])
async def start_sign_up(body: SignUpStart, services: ServicesDep) -> SignUpStarted:
    async with services.engine.connect() as connection:
        attempt = await _plan_account(connection, body.username, body.invite_token)
        taken = await connection.scalar(
            text("SELECT 1 FROM users WHERE username = :username"), {"username": body.username}
        )
    if taken:
        raise ApiError(409, "username_taken")
    response = await registration_response(services, body.username, body.registration_request)
    try:
        token = services.sign_ups.add(attempt)
    except StoreFullError:
        raise ApiError(429, "too_many_requests") from None
    return SignUpStarted(
        sign_up_token=token,
        user_id=attempt.user_id,
        username=body.username,
        registration_response=response,
    )


class SignUpFinish(Message):
    sign_up_token: Token
    registration_record: OpaqueText
    public_key: PublicKey
    encrypted_private_key: EncryptedRecord
    encrypted_share1: EncryptedRecord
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
    try:
        async with services.engine.begin() as connection:
            if attempt.invite_hash:
                await _use_invite(connection, attempt.invite_hash)
            else:
                await _check_open_sign_up(connection, services)
            await connection.execute(
                text("""
                    INSERT INTO users (id, username, role, opaque_record, public_key,
                        encrypted_private_key, encrypted_share1, share2, recovery_proof_hash)
                    VALUES (:id, :username, :role, :registration_record, :public_key,
                        :encrypted_private_key, :encrypted_share1, :share2, :recovery_proof_hash)
                """),
                {
                    "id": attempt.user_id,
                    "username": attempt.username,
                    "role": attempt.role,
                    "registration_record": body.registration_record,
                    "public_key": body.public_key,
                    "encrypted_private_key": body.encrypted_private_key,
                    "encrypted_share1": body.encrypted_share1,
                    "share2": body.share2,
                    "recovery_proof_hash": body.recovery_proof_hash,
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
    except IntegrityError as error:
        if "users_username_key" not in str(error.orig):
            raise
        # Somebody else took the name since the first step. The database lets only one in.
        raise ApiError(409, "username_taken") from None


@router.post("/signup/activate", status_code=204)
async def activate(body: RecoveryProof, services: ServicesDep) -> None:
    async with services.engine.begin() as connection:
        user_id = await connection.scalar(
            text("""
                UPDATE users SET state = 'active'
                WHERE username = :username AND state = 'pending'
                    AND recovery_proof_hash = :proof_hash
                RETURNING id
            """),
            {
                "username": body.username,
                "proof_hash": hashlib.sha256(body.recovery_proof).digest(),
            },
        )
        if user_id is None:
            raise ApiError(401, "activation_failed")
        await audit(connection, "user.activated", actor=user_id, target=user_id)
