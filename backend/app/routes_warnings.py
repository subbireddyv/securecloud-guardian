"""Activity warnings. The activity service finds them, and only an admin sees or closes them."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter
from sqlalchemy import text

from app.access import Admin, ServicesDep
from app.audit import audit
from app.errors import ApiError
from app.messages import Message

router = APIRouter(prefix="/api")

CLOSED_SHOWN = 50


class ActivityWarning(Message):
    id: int
    user_id: UUID
    username: str
    window_end: datetime
    # From 0 to 100. It is not how likely an attack is.
    score: int
    found_by: Literal["rule", "model", "both"]
    reason: str
    state: Literal["open", "fine", "handled"]
    closed_by: str | None
    closed_at: datetime | None


class Warnings(Message):
    # False if the service has not finished a check for five minutes.
    running: bool
    checked_at: datetime | None
    open: list[ActivityWarning]
    closed: list[ActivityWarning]
    # Names of active users without enough activity to compare with.
    not_enough_activity: list[str]


@router.get("/warnings")
async def list_warnings(_: Admin, services: ServicesDep) -> Warnings:
    async with services.engine.connect() as connection:
        service = (
            await connection.execute(
                text("""
                    SELECT checked_at,
                        coalesce(checked_at > now() - interval '5 minutes', false) AS running
                    FROM activity_service
                """)
            )
        ).one()
        rows = await connection.execute(
            text("""
                (SELECT w.*, u.username, NULL AS closed_by_name
                 FROM activity_warnings w JOIN users u ON u.id = w.user_id
                 WHERE w.state = 'open' ORDER BY w.score DESC, w.id DESC)
                UNION ALL
                (SELECT w.*, u.username, a.username
                 FROM activity_warnings w JOIN users u ON u.id = w.user_id
                 LEFT JOIN users a ON a.id = w.closed_by
                 WHERE w.state <> 'open' ORDER BY w.closed_at DESC, w.id DESC LIMIT :closed)
            """),
            {"closed": CLOSED_SHOWN},
        )
        warnings = [
            ActivityWarning(
                id=row.id,
                user_id=row.user_id,
                username=row.username,
                window_end=row.window_end,
                score=row.score,
                found_by=row.found_by,
                reason=row.reason,
                state=row.state,
                closed_by=row.closed_by_name,
                closed_at=row.closed_at,
            )
            for row in rows
        ]
        new_users = await connection.scalars(
            text("""
                SELECT u.username FROM users u JOIN activity_history h ON h.user_id = u.id
                WHERE u.state = 'active' AND NOT h.enough ORDER BY u.username
            """)
        )
        return Warnings(
            running=service.running,
            checked_at=service.checked_at,
            open=[warning for warning in warnings if warning.state == "open"],
            closed=[warning for warning in warnings if warning.state != "open"],
            not_enough_activity=list(new_users),
        )


class ClosedState(Message):
    state: Literal["fine", "handled"]
    # The score that the admin saw. If the warning was raised since then, it stays open.
    score: int


@router.post("/warnings/{warning_id}/close", status_code=204)
async def close_warning(
    warning_id: int, body: ClosedState, admin: Admin, services: ServicesDep
) -> None:
    """Changes only the warning. What happens to the user is a separate decision."""
    async with services.engine.begin() as connection:
        user_id = await connection.scalar(
            text("""
                UPDATE activity_warnings
                SET state = :state, closed_by = :admin, closed_at = now()
                WHERE id = :id AND state = 'open' AND score = :score RETURNING user_id
            """),
            {
                "id": warning_id,
                "state": body.state,
                "score": body.score,
                "admin": admin.id,
            },
        )
        if user_id is None:
            raise ApiError(404, "not_found")
        await audit(connection, f"warning.{body.state}", actor=admin.id, target=user_id)
