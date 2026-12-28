"""Setting a new password: with the recovery code, or with the current password."""

import hashlib
import hmac
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from sqlalchemy import text

from app.access import SESSION_COOKIE, CurrentUser, ServicesDep, hash_token, limited
from app.audit import audit
from app.errors import ApiError
from app.messages import (
    EncryptedRecord,
    Hash,
    Message,
    OpaqueText,
    RecoveryProof,
    Share,
    Token,
)
from app.opaque import OpaqueRefusedError
from app.registration import find_active_user, registration_response
from app.services import PasswordChange, RecoveryAttempt
from app.single_use import StoreFullError

router = APIRouter(prefix="/api")


class RecoveryStarted(Message):
    recovery_token: str
    user_id: UUID
    encrypted_private_key: EncryptedRecord
    share2: Share


@router.post("/recovery/start", dependencies=[Depends(limited("recovery"))])
async def start_recovery(body: RecoveryProof, services: ServicesDep) -> RecoveryStarted:
    user = await find_active_user(services, body.username)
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
    response = await registration_response(services, attempt.username, body.registration_request)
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


class PasswordStart(Message):
    login_id: Token
    login_finish: OpaqueText
    registration_request: OpaqueText


class PasswordStarted(Message):
    change_token: str
    registration_response: str
    encrypted_share1: EncryptedRecord


@router.post("/password/start")
async def start_password_change(
    body: PasswordStart, user: CurrentUser, services: ServicesDep
) -> PasswordStarted:
    """Needs a new login with the current password, so an open page is not enough."""
    attempt = services.logins.take(body.login_id)
    if attempt is None:
        raise ApiError(403, "password_wrong")
    try:
        if attempt.user_id != user.id or attempt.record is None:
            # Counts as a failed login too, or this would be a way to guess without a trace.
            raise OpaqueRefusedError
        await services.opaque.finish_login(attempt.state, body.login_finish)
    except OpaqueRefusedError:
        async with services.engine.begin() as connection:
            await audit(connection, "login.failed", target=attempt.user_id)
        raise ApiError(403, "password_wrong") from None
    async with services.engine.connect() as connection:
        share1 = await connection.scalar(
            text("SELECT encrypted_share1 FROM users WHERE id = :id AND opaque_record = :record"),
            {"id": user.id, "record": attempt.record},
        )
    if share1 is None:
        raise ApiError(403, "password_wrong")
    response = await registration_response(services, user.username, body.registration_request)
    try:
        token = services.password_changes.add(PasswordChange(user.id, attempt.record))
    except StoreFullError:
        raise ApiError(429, "too_many_requests") from None
    return PasswordStarted(
        change_token=token, registration_response=response, encrypted_share1=share1
    )


class PasswordFinish(Message):
    change_token: Token
    registration_record: OpaqueText
    encrypted_share1: EncryptedRecord


@router.post("/password/finish", status_code=204)
async def finish_password_change(
    body: PasswordFinish, request: Request, user: CurrentUser, services: ServicesDep
) -> None:
    change = services.password_changes.take(body.change_token)
    if change is None or change.user_id != user.id:
        raise ApiError(403, "password_wrong")
    async with services.engine.begin() as connection:
        # The shares stay the same, so the recovery code still works.
        updated = await connection.scalar(
            text("""
                UPDATE users SET opaque_record = :record, encrypted_share1 = :share1
                WHERE id = :id AND state = 'active' AND opaque_record = :old_record
                RETURNING id
            """),
            {
                "id": user.id,
                "old_record": change.record,
                "record": body.registration_record,
                "share1": body.encrypted_share1,
            },
        )
        if updated is None:
            raise ApiError(403, "password_wrong")
        await connection.execute(
            text("DELETE FROM sessions WHERE user_id = :id AND token_hash <> :current"),
            {"id": user.id, "current": hash_token(request.cookies[SESSION_COOKIE])},
        )
        await audit(connection, "password.changed", actor=user.id, target=user.id)
