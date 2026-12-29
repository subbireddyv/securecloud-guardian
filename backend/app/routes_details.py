"""The personal details of the logged-in user, and deleting the account."""

from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Response
from sqlalchemy import text

from app.access import SESSION_COOKIE, CurrentUser, ServicesDep, User
from app.audit import audit
from app.cleanup import purge_files
from app.errors import ApiError
from app.messages import (
    Email,
    EncryptedRecord,
    LoginKind,
    Message,
    NewLogins,
    OpaqueText,
    PersonName,
    Phone,
    RegistrationRequests,
    Token,
)
from app.registration import (
    add_logins,
    check_names_are_free,
    check_password,
    registration_responses,
    share1_of,
    username_hash,
)
from app.routes_accounts import COOKIE_PATH
from app.services import PasswordChange, Services
from app.single_use import StoreFullError

router = APIRouter(prefix="/api")


class FullName(Message):
    first_name: PersonName
    last_name: PersonName


@router.put("/account/name", status_code=204)
async def change_name(body: FullName, user: CurrentUser, services: ServicesDep) -> None:
    async with services.engine.begin() as connection:
        await connection.execute(
            text("""
                INSERT INTO user_details VALUES (:id, :first_name, :last_name)
                ON CONFLICT (user_id) DO UPDATE
                SET first_name = excluded.first_name, last_name = excluded.last_name
            """),
            {"id": user.id, **body.model_dump()},
        )
        await audit(connection, "account.name_changed", actor=user.id, target=user.id)


class PasswordProof(Message):
    """A new login with the current password."""

    login_id: Token
    login_finish: OpaqueText


class ContactStart(PasswordProof):
    email: Email | None = None
    phone: Phone | None = None
    registration_requests: RegistrationRequests


class ContactStarted(Message):
    change_token: str
    registration_responses: dict[LoginKind, str]
    encrypted_share1: EncryptedRecord


@router.post("/account/contact/start")
async def start_contact_change(
    body: ContactStart, user: CurrentUser, services: ServicesDep
) -> ContactStarted:
    record = await check_password(services, user, body.login_id, body.login_finish)
    names: dict[LoginKind, str] = {}
    if body.email:
        names["email"] = body.email
    if body.phone:
        names["phone"] = body.phone
    if not names:
        raise ApiError(400, "bad_request")
    async with services.engine.connect() as connection:
        share1 = await share1_of(connection, user, record)
        await check_names_are_free(services, connection, names, user.id)
    responses = await registration_responses(services, names, body.registration_requests)
    try:
        token = services.contact_changes.add(PasswordChange(user.id, record, names))
    except StoreFullError:
        raise ApiError(429, "too_many_requests") from None
    return ContactStarted(
        change_token=token, registration_responses=responses, encrypted_share1=share1
    )


class ContactFinish(Message):
    change_token: Token
    logins: NewLogins


@router.post("/account/contact/finish", status_code=204)
async def finish_contact_change(
    body: ContactFinish, user: CurrentUser, services: ServicesDep
) -> None:
    change = services.contact_changes.take(body.change_token)
    if change is None or change.user_id != user.id:
        raise ApiError(403, "password_wrong")
    async with services.engine.begin() as connection:
        await connection.execute(
            text("SELECT 1 FROM users WHERE id = :id FOR UPDATE"), {"id": user.id}
        )
        await share1_of(connection, user, change.record)
        await connection.execute(
            text("DELETE FROM login_names WHERE user_id = :id AND kind = ANY (:kinds)"),
            {"id": user.id, "kinds": list(change.names)},
        )
        await add_logins(connection, user.id, change.names, body.logins)
        await audit(connection, "account.contact_changed", actor=user.id, target=user.id)


async def _delete_account(services: Services, user: User) -> list[UUID]:
    """Returns the files whose pieces are still on the nodes."""
    async with services.engine.begin() as connection:
        if user.role == "admin":
            # The same lock as for disabling, so two admins cannot leave at the same moment.
            admins = await connection.scalars(
                text("""
                    SELECT id FROM users WHERE role = 'admin' AND state = 'active'
                    ORDER BY id FOR UPDATE
                """)
            )
            if list(admins) == [user.id]:
                raise ApiError(409, "last_admin")
        # In the same order as finishing an upload: first the files, then the user.
        await connection.execute(
            text("SELECT 1 FROM files WHERE owner_id = :id ORDER BY id FOR UPDATE"),
            {"id": user.id},
        )
        found = await connection.scalar(
            text("SELECT 1 FROM users WHERE id = :id AND state = 'active' FOR UPDATE"),
            {"id": user.id},
        )
        if not found:
            raise ApiError(401, "login_required")
        await connection.execute(
            text("""
                DELETE FROM file_keys WHERE receiver_id = :id
                    OR file_id IN (SELECT id FROM files WHERE owner_id = :id)
            """),
            {"id": user.id},
        )
        files = list(
            await connection.scalars(text("SELECT * FROM abandon_files(:id)"), {"id": user.id})
        )
        await connection.execute(text("DELETE FROM invites WHERE user_id = :id"), {"id": user.id})
        await connection.execute(
            text("INSERT INTO deleted_usernames VALUES (:hash) ON CONFLICT DO NOTHING"),
            {"hash": username_hash(services, user.username)},
        )
        # Sessions, login records, details and warnings of the user go with this row.
        await connection.execute(text("DELETE FROM users WHERE id = :id"), {"id": user.id})
        await audit(connection, "account.deleted", actor=user.id, target=user.id)
    for key in [key for key in services.recent_downloads if key[0] == user.id]:
        del services.recent_downloads[key]
    return files


@router.post("/account/delete", status_code=204)
async def delete_account(
    body: PasswordProof,
    user: CurrentUser,
    services: ServicesDep,
    response: Response,
    tasks: BackgroundTasks,
) -> None:
    await check_password(services, user, body.login_id, body.login_finish)
    files = await _delete_account(services, user)
    # Many files take a while. If a node is down, the regular cleanup tries again.
    tasks.add_task(purge_files, services, files)
    response.delete_cookie(SESSION_COOKIE, path=COOKIE_PATH, httponly=True, samesite="strict")
