"""A new password or a new recovery code. Each needs the current password or the old code."""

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
    LoginKind,
    Message,
    NewLogins,
    OpaqueText,
    RecoveryProof,
    RegistrationRequests,
    Share,
    Token,
)
from app.registration import (
    check_password,
    find_active_user,
    read_names,
    registration_responses,
    replace_logins,
    share1_of,
)
from app.services import PasswordChange, RecoveryAttempt
from app.single_use import StoreFullError

router = APIRouter(prefix="/api")


class RecoveryStarted(Message):
    recovery_token: str
    user_id: UUID
    encrypted_private_key: EncryptedRecord
    share2: Share
    username: str
    # Every name of the account gets a new login record.
    login_kinds: list[LoginKind]


@router.post("/recovery/start", dependencies=[Depends(limited("recovery"))])
async def start_recovery(body: RecoveryProof, services: ServicesDep) -> RecoveryStarted:
    user = await find_active_user(services, body.login_name)
    # An unknown name goes through the same steps as a wrong code.
    expected = user.recovery_proof_hash if user else bytes(32)
    matches = hmac.compare_digest(hashlib.sha256(body.recovery_proof).digest(), expected)
    if user is None or not matches:
        if user:
            async with services.engine.begin() as connection:
                await audit(connection, "recovery.failed", target=user.id)
        raise ApiError(401, "recovery_failed")
    async with services.engine.connect() as connection:
        names = await read_names(connection, user.id)
    try:
        token = services.recoveries.add(RecoveryAttempt(user.id, names, expected))
    except StoreFullError:
        raise ApiError(429, "too_many_requests") from None
    async with services.engine.begin() as connection:
        await audit(connection, "recovery.started", actor=user.id, target=user.id)
    return RecoveryStarted(
        recovery_token=token,
        user_id=user.id,
        encrypted_private_key=user.encrypted_private_key,
        share2=user.share2,
        username=user.username,
        login_kinds=list(names),
    )


class RecoveryPassword(Message):
    recovery_token: Token
    registration_requests: RegistrationRequests


class RecoveryPasswordReply(Message):
    registration_responses: dict[LoginKind, str]


@router.post("/recovery/password")
async def start_new_password(
    body: RecoveryPassword, services: ServicesDep
) -> RecoveryPasswordReply:
    attempt = services.recoveries.peek(body.recovery_token)
    if attempt is None:
        raise ApiError(401, "recovery_failed")
    responses = await registration_responses(services, attempt.names, body.registration_requests)
    return RecoveryPasswordReply(registration_responses=responses)


class RecoveryFinish(Message):
    recovery_token: Token
    logins: NewLogins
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
                UPDATE users SET share2 = :share2, recovery_proof_hash = :new_hash,
                    recovery_code_saved = true
                WHERE id = :id AND state = 'active' AND recovery_proof_hash = :old_hash
                RETURNING id
            """),
            {
                "id": attempt.user_id,
                "old_hash": attempt.proof_hash,
                "share2": body.share2,
                "new_hash": body.recovery_proof_hash,
            },
        )
        if updated is None or not await replace_logins(
            connection, attempt.user_id, attempt.names, body.logins
        ):
            raise ApiError(401, "recovery_failed")
        await connection.execute(
            text("DELETE FROM sessions WHERE user_id = :id"), {"id": attempt.user_id}
        )
        await audit(connection, "recovery.finished", actor=attempt.user_id, target=attempt.user_id)


class PasswordStart(Message):
    login_id: Token
    login_finish: OpaqueText
    registration_requests: RegistrationRequests


class PasswordStarted(Message):
    change_token: str
    registration_responses: dict[LoginKind, str]
    encrypted_share1: EncryptedRecord


@router.post("/password/start")
async def start_password_change(
    body: PasswordStart, user: CurrentUser, services: ServicesDep
) -> PasswordStarted:
    record = await check_password(services, user, body.login_id, body.login_finish)
    async with services.engine.connect() as connection:
        share1 = await share1_of(connection, user, record)
        names = await read_names(connection, user.id)
    responses = await registration_responses(services, names, body.registration_requests)
    try:
        token = services.password_changes.add(PasswordChange(user.id, record, names))
    except StoreFullError:
        raise ApiError(429, "too_many_requests") from None
    return PasswordStarted(
        change_token=token, registration_responses=responses, encrypted_share1=share1
    )


class PasswordFinish(Message):
    change_token: Token
    logins: NewLogins


@router.post("/password/finish", status_code=204)
async def finish_password_change(
    body: PasswordFinish, request: Request, user: CurrentUser, services: ServicesDep
) -> None:
    change = services.password_changes.take(body.change_token)
    if change is None or change.user_id != user.id:
        raise ApiError(403, "password_wrong")
    async with services.engine.begin() as connection:
        await connection.execute(
            text("SELECT 1 FROM users WHERE id = :id FOR UPDATE"), {"id": user.id}
        )
        # The old record must still be there, so two changes cannot overwrite each other.
        await share1_of(connection, user, change.record)
        # The shares stay the same, so the recovery code still works.
        if not await replace_logins(connection, user.id, change.names, body.logins):
            raise ApiError(403, "password_wrong")
        await connection.execute(
            text("DELETE FROM sessions WHERE user_id = :id AND token_hash <> :current"),
            {"id": user.id, "current": hash_token(request.cookies[SESSION_COOKIE])},
        )
        await audit(connection, "password.changed", actor=user.id, target=user.id)


class RecoveryCodeStarted(PasswordStarted):
    encrypted_private_key: EncryptedRecord
    share2: Share


@router.post("/account/recovery-code/start")
async def start_new_recovery_code(
    body: PasswordStart, user: CurrentUser, services: ServicesDep
) -> RecoveryCodeStarted:
    """The code is made from new shares, so every login record needs its new first share."""
    record = await check_password(services, user, body.login_id, body.login_finish)
    async with services.engine.connect() as connection:
        share1 = await share1_of(connection, user, record)
        names = await read_names(connection, user.id)
        keys = (
            await connection.execute(
                text("SELECT encrypted_private_key, share2 FROM users WHERE id = :id"),
                {"id": user.id},
            )
        ).one()
    responses = await registration_responses(services, names, body.registration_requests)
    try:
        token = services.recovery_code_changes.add(PasswordChange(user.id, record, names))
    except StoreFullError:
        raise ApiError(429, "too_many_requests") from None
    return RecoveryCodeStarted(
        change_token=token,
        registration_responses=responses,
        encrypted_share1=share1,
        encrypted_private_key=keys.encrypted_private_key,
        share2=keys.share2,
    )


class RecoveryCodeFinish(Message):
    change_token: Token
    logins: NewLogins
    share2: Share
    recovery_proof_hash: Hash


@router.post("/account/recovery-code/finish", status_code=204)
async def finish_new_recovery_code(
    body: RecoveryCodeFinish, user: CurrentUser, services: ServicesDep
) -> None:
    change = services.recovery_code_changes.take(body.change_token)
    if change is None or change.user_id != user.id:
        raise ApiError(403, "recovery_code_expired")
    async with services.engine.begin() as connection:
        await connection.execute(
            text("SELECT 1 FROM users WHERE id = :id FOR UPDATE"), {"id": user.id}
        )
        # Fails if the password or the code was changed since the first step.
        await share1_of(connection, user, change.record)
        if not await replace_logins(connection, user.id, change.names, body.logins):
            raise ApiError(403, "recovery_code_expired")
        await connection.execute(
            text("""
                UPDATE users SET share2 = :share2, recovery_proof_hash = :proof_hash,
                    recovery_code_saved = true
                WHERE id = :id
            """),
            {"id": user.id, "share2": body.share2, "proof_hash": body.recovery_proof_hash},
        )
        await audit(connection, "recovery.code_changed", actor=user.id, target=user.id)
