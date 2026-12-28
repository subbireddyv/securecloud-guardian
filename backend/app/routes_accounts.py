import hashlib
import hmac
import secrets
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import Row, text
from sqlalchemy.exc import IntegrityError

from app.access import (
    SESSION_COOKIE,
    CurrentUser,
    Role,
    ServicesDep,
    hash_token,
    limited,
)
from app.audit import audit
from app.errors import ApiError
from app.messages import (
    EncryptedRecord,
    Hash,
    Message,
    OpaqueText,
    PublicKey,
    Share,
    Token,
    Username,
)
from app.opaque import OpaqueRefusedError
from app.services import LoginAttempt, RecoveryAttempt, Services
from app.single_use import StoreFullError

router = APIRouter(prefix="/api")

COOKIE_PATH = "/api"


async def _find_active_user(services: Services, username: str) -> Row[Any] | None:
    async with services.engine.connect() as connection:
        return (
            await connection.execute(
                text("SELECT * FROM users WHERE username = :username AND state = 'active'"),
                {"username": username},
            )
        ).one_or_none()


async def _registration_response(services: Services, username: str, request: str) -> str:
    try:
        return await services.opaque.register(username, request)
    except OpaqueRefusedError:
        raise ApiError(400, "bad_request") from None


class SignUpStart(Message):
    invite_token: Token
    username: Username
    registration_request: OpaqueText


class SignUpStarted(Message):
    user_id: UUID
    role: Role
    username: str
    registration_response: str


@router.post("/signup/start", dependencies=[Depends(limited("signup"))])
async def start_sign_up(body: SignUpStart, services: ServicesDep) -> SignUpStarted:
    async with services.engine.connect() as connection:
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
        taken = await connection.scalar(
            text("SELECT 1 FROM users WHERE username = :username"), {"username": body.username}
        )
    if taken:
        raise ApiError(409, "username_taken")
    response = await _registration_response(services, body.username, body.registration_request)
    return SignUpStarted(
        user_id=invite.user_id,
        role=invite.role,
        username=body.username,
        registration_response=response,
    )


class SignUpFinish(Message):
    invite_token: Token
    username: Username
    registration_record: OpaqueText
    public_key: PublicKey
    encrypted_private_key: EncryptedRecord
    encrypted_share1: EncryptedRecord
    share2: Share
    recovery_proof_hash: Hash


@router.post("/signup/finish", status_code=204)
async def finish_sign_up(body: SignUpFinish, services: ServicesDep) -> None:
    try:
        async with services.engine.begin() as connection:
            # One statement checks and uses the invite, so two requests cannot both succeed.
            invite = (
                await connection.execute(
                    text("""
                        UPDATE invites SET used_at = now()
                        WHERE token_hash = :token AND used_at IS NULL AND expires_at > now()
                        RETURNING user_id, role
                    """),
                    {"token": hash_token(body.invite_token)},
                )
            ).one_or_none()
            if invite is None:
                raise ApiError(403, "invite_not_valid")
            await connection.execute(
                text("""
                    INSERT INTO users (id, username, role, opaque_record, public_key,
                        encrypted_private_key, encrypted_share1, share2, recovery_proof_hash)
                    VALUES (:id, :username, :role, :registration_record, :public_key,
                        :encrypted_private_key, :encrypted_share1, :share2, :recovery_proof_hash)
                """),
                {
                    "id": invite.user_id,
                    "role": invite.role,
                    "username": body.username,
                    "registration_record": body.registration_record,
                    "public_key": body.public_key,
                    "encrypted_private_key": body.encrypted_private_key,
                    "encrypted_share1": body.encrypted_share1,
                    "share2": body.share2,
                    "recovery_proof_hash": body.recovery_proof_hash,
                },
            )
            await audit(connection, "user.signed_up", actor=invite.user_id, target=invite.user_id)
    except IntegrityError:
        raise ApiError(409, "username_taken") from None


class RecoveryProof(Message):
    username: Username
    recovery_proof: Hash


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


class LoginStart(Message):
    username: Username
    login_request: OpaqueText


class LoginStarted(Message):
    login_id: str
    login_response: str


@router.post("/login/start", dependencies=[Depends(limited("login"))])
async def start_login(body: LoginStart, services: ServicesDep) -> LoginStarted:
    user = await _find_active_user(services, body.username)
    record = user.opaque_record if user else None
    try:
        started = await services.opaque.start_login(body.username, record, body.login_request)
    except OpaqueRefusedError:
        raise ApiError(400, "bad_request") from None
    attempt = LoginAttempt(started.state, user.id if user else None, record)
    try:
        login_id = services.logins.add(attempt)
    except StoreFullError:
        raise ApiError(429, "too_many_requests") from None
    return LoginStarted(login_id=login_id, login_response=started.response)


class LoginFinish(Message):
    login_id: Token
    login_finish: OpaqueText


class LoggedIn(Message):
    user_id: UUID
    username: str
    role: Role
    encrypted_private_key: EncryptedRecord
    encrypted_share1: EncryptedRecord
    share2: Share


@router.post("/login/finish")
async def finish_login(body: LoginFinish, services: ServicesDep, response: Response) -> LoggedIn:
    attempt = services.logins.take(body.login_id)
    if attempt is None:
        raise ApiError(401, "login_failed")
    try:
        await services.opaque.finish_login(attempt.state, body.login_finish)
    except OpaqueRefusedError:
        if attempt.user_id:
            async with services.engine.begin() as connection:
                await audit(connection, "login.failed", target=attempt.user_id)
        raise ApiError(401, "login_failed") from None

    token = secrets.token_urlsafe(32)
    lifetime = services.settings.session_lifetime
    async with services.engine.begin() as connection:
        # The record is checked again: a recovery or an admin may have been faster.
        user = (
            await connection.execute(
                text("""
                    SELECT * FROM users
                    WHERE id = :id AND state = 'active' AND opaque_record = :record
                    FOR SHARE
                """),
                {"id": attempt.user_id, "record": attempt.record},
            )
        ).one_or_none()
        if user is None:
            raise ApiError(401, "login_failed")
        await connection.execute(
            text("""
                INSERT INTO sessions (token_hash, user_id, expires_at)
                VALUES (:token, :user_id, now() + :lifetime)
            """),
            {"token": hash_token(token), "user_id": user.id, "lifetime": lifetime},
        )
        await audit(connection, "login.succeeded", actor=user.id, target=user.id)
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=int(lifetime.total_seconds()),
        path=COOKIE_PATH,
        httponly=True,
        samesite="strict",
    )
    return LoggedIn(
        user_id=user.id,
        username=user.username,
        role=user.role,
        encrypted_private_key=user.encrypted_private_key,
        encrypted_share1=user.encrypted_share1,
        share2=user.share2,
    )


@router.post("/logout", status_code=204)
async def log_out(
    request: Request, user: CurrentUser, services: ServicesDep, response: Response
) -> None:
    async with services.engine.begin() as connection:
        await connection.execute(
            text("DELETE FROM sessions WHERE token_hash = :token"),
            {"token": hash_token(request.cookies[SESSION_COOKIE])},
        )
        await audit(connection, "logout", actor=user.id, target=user.id)
    response.delete_cookie(SESSION_COOKIE, path=COOKIE_PATH, httponly=True, samesite="strict")


class RecoveryStarted(Message):
    recovery_token: str
    user_id: UUID
    encrypted_private_key: EncryptedRecord
    share2: Share


@router.post("/recovery/start", dependencies=[Depends(limited("recovery"))])
async def start_recovery(body: RecoveryProof, services: ServicesDep) -> RecoveryStarted:
    user = await _find_active_user(services, body.username)
    # An unknown name goes through the same steps as a wrong code.
    expected = user.recovery_proof_hash if user else bytes(32)
    matches = hmac.compare_digest(hashlib.sha256(body.recovery_proof).digest(), expected)
    if user is None or not matches:
        if user:
            async with services.engine.begin() as connection:
                await audit(connection, "recovery.failed", target=user.id)
        raise ApiError(401, "recovery_failed")
    try:
        token = services.recoveries.add(RecoveryAttempt(user.id, user.username, expected))
    except StoreFullError:
        raise ApiError(429, "too_many_requests") from None
    async with services.engine.begin() as connection:
        await audit(connection, "recovery.started", actor=user.id, target=user.id)
    return RecoveryStarted(
        recovery_token=token,
        user_id=user.id,
        encrypted_private_key=user.encrypted_private_key,
        share2=user.share2,
    )


class RecoveryPassword(Message):
    recovery_token: Token
    registration_request: OpaqueText


class RecoveryPasswordReply(Message):
    registration_response: str


@router.post("/recovery/password")
async def start_new_password(
    body: RecoveryPassword, services: ServicesDep
) -> RecoveryPasswordReply:
    attempt = services.recoveries.peek(body.recovery_token)
    if attempt is None:
        raise ApiError(401, "recovery_failed")
    response = await _registration_response(services, attempt.username, body.registration_request)
    return RecoveryPasswordReply(registration_response=response)


class RecoveryFinish(Message):
    recovery_token: Token
    registration_record: OpaqueText
    encrypted_share1: EncryptedRecord
    share2: Share
    recovery_proof_hash: Hash


@router.post("/recovery/finish", status_code=204)
async def finish_recovery(body: RecoveryFinish, services: ServicesDep) -> None:
    attempt = services.recoveries.take(body.recovery_token)
    if attempt is None:
        raise ApiError(401, "recovery_failed")
    async with services.engine.begin() as connection:
        # The old hash is checked again, so one code cannot be used for two recoveries.
        updated = await connection.scalar(
            text("""
                UPDATE users SET opaque_record = :record, encrypted_share1 = :share1,
                    share2 = :share2, recovery_proof_hash = :new_hash
                WHERE id = :id AND state = 'active' AND recovery_proof_hash = :old_hash
                RETURNING id
            """),
            {
                "id": attempt.user_id,
                "old_hash": attempt.proof_hash,
                "record": body.registration_record,
                "share1": body.encrypted_share1,
                "share2": body.share2,
                "new_hash": body.recovery_proof_hash,
            },
        )
        if updated is None:
            raise ApiError(401, "recovery_failed")
        await connection.execute(
            text("DELETE FROM sessions WHERE user_id = :id"), {"id": attempt.user_id}
        )
        await audit(connection, "recovery.finished", actor=attempt.user_id, target=attempt.user_id)
