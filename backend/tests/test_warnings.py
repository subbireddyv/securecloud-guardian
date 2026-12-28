"""The backend cannot create warnings, so closing a real one is tested in the browser tests."""

import pytest
from sqlalchemy import text

from app.services import Services
from tests.conftest import NewPerson

pytestmark = pytest.mark.anyio


async def test_new_users_do_not_have_enough_activity(new_person: NewPerson) -> None:
    admin, person = await new_person("admin"), await new_person("user")
    disabled = await new_person("user", "disabled")
    reply = (await admin.client.get("/api/warnings")).json()
    assert person.username in reply["notEnoughActivity"]
    assert disabled.username not in reply["notEnoughActivity"]


async def test_only_an_open_warning_can_be_closed(
    new_person: NewPerson, services: Services
) -> None:
    admin = await new_person("admin")
    path = "/api/warnings/999999999/close"
    assert (await admin.client.post(path, json={"state": "fine", "score": 50})).status_code == 404
    for wrong in ({"state": "open", "score": 50}, {"state": "", "score": 50}, {"state": "fine"}):
        assert (await admin.client.post(path, json=wrong)).status_code == 422
    async with services.engine.connect() as connection:
        count = await connection.scalar(
            text("SELECT count(*) FROM audit_log WHERE actor_id = :id"), {"id": admin.id}
        )
    assert count == 0
