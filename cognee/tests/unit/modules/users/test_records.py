"""The audit record and how long the logs are kept, over HTTP.

The contract: what is decided, shared, set and signed in to is written down with who did it and
from where; no secret and nothing that was typed is in it; a manager reads only their team.
"""

from uuid import uuid4

import pytest

from cognee.infrastructure.background_tasks import wait_for_background_tasks
from cognee.modules.users.methods import create_user
from cognee.tests.unit.modules.users.test_account_approval import _as, _use_database
from cognee.tests.unit.modules.users.test_notifications import (
    _settings,
    client,
    world,
)

RECORDS = "/api/v1/records"
PASSWORD = "a long enough password"


@pytest.fixture(autouse=True, scope="module")
def _isolated_db():
    _use_database("test_records")


def _read(client, user, **filters):  # noqa: F811
    client.portal.call(wait_for_background_tasks, 10)
    answer = _as(client, user)("GET", f"{RECORDS}/audit", params=filters)
    client.cookies.clear()
    assert answer.status_code == 200, answer.text
    return answer.json()


def _sign_in(client, email, password):  # noqa: F811
    client.cookies.clear()
    answer = client.post("/api/v1/auth/login", data={"username": email, "password": password})
    client.cookies.clear()
    return answer.status_code


def test_sign_ins(client, world):  # noqa: F811
    email = f"{uuid4()}@example.org"
    client.portal.call(lambda: create_user(email, PASSWORD, is_verified=True))
    typed = "typed by mistake"
    for password, status in ((typed, 400), (typed, 400), (PASSWORD, 200), (typed, 400)):
        assert _sign_in(client, email, password) == status
        client.portal.call(wait_for_background_tasks, 10)
    assert _sign_in(client, f"{uuid4()}@example.org", typed) == 400

    page = _read(client, world.administrator, kind="signIn", account=email.upper())
    assert [(row["action"], row["details"]) for row in page["rows"]] == [
        ("sign_in_failed", {"way": "password", "reason": "wrong_password", "tries": "1"}),
        ("signed_in", {"way": "password"}),
        ("sign_in_failed", {"way": "password", "reason": "wrong_password", "tries": "2"}),
        ("sign_in_failed", {"way": "password", "reason": "wrong_password", "tries": "1"}),
    ]
    assert {(row["subject"], row["actor"], row["via"]) for row in page["rows"]} == {
        (email, email, "api")
    }
    assert typed not in str(_read(client, world.administrator, limit=200))


def test_reading_on(client, world):  # noqa: F811
    whole = _read(client, world.administrator, limit=200)["rows"]
    assert len(whole) > 2
    first = _read(client, world.administrator, limit=2)
    assert (first["rows"], first["hasMore"]) == (whole[:2], True)
    rest = _read(client, world.administrator, limit=200, after=whole[1]["id"])
    assert (rest["rows"], rest["hasMore"]) == (whole[2:], False)


def test_who_may_read(client, world):  # noqa: F811
    nobody = client.portal.call(lambda: create_user(f"{uuid4()}@example.org", PASSWORD))
    for path in ("audit", "keeping", "log?since=2026-01-01T00:00:00Z&until=2027-01-01T00:00:00Z"):
        assert _as(client, nobody)("GET", f"{RECORDS}/{path}").status_code == 403
    body = {"log": 1, "calls": 1}
    assert _as(client, nobody)("PUT", f"{RECORDS}/keeping", json=body).status_code == 403


def test_keeping(client, world):  # noqa: F811
    administrator = _as(client, world.administrator)
    now = administrator("GET", f"{RECORDS}/keeping").json()
    assert (now["log"], now["calls"], now["changed_by"]) == (None, None, None)

    checked = administrator("POST", f"{RECORDS}/keeping/check", json={"log": None, "calls": 30})
    assert checked.json() == {"calls": 0, "log_days": 0}
    saved = administrator("PUT", f"{RECORDS}/keeping", json={"log": None, "calls": 30})
    assert (saved.json()["log"], saved.json()["calls"]) == (None, 30)
    assert administrator("PUT", f"{RECORDS}/keeping", json={"calls": 30}).status_code in (400, 422)

    [row] = _read(client, world.administrator, kind="setting", limit=1)["rows"]
    assert row["action"] == "keeping_changed"
    assert row["changes"] == [
        {"name": "log", "before": None, "after": None},
        {"name": "calls", "before": None, "after": "30"},
    ]


def test_a_secret_is_not_in_a_changed_setting():
    from cognee.modules.users.approval.history import record_setting
    from cognee.modules.users.models import User
    from cognee.modules.users.server_settings import SettingEvent

    added = []

    class Session:
        add = staticmethod(added.append)

    actor = User(id=uuid4(), email="a@example.org")
    record_setting(
        Session(),
        SettingEvent("mail_changed", actor),
        {"host": "one", "password": "old-secret", "changed_by": "x"},
        {"host": "two", "password": "new-secret", "changed_by": "y"},
    )
    assert added[0].details == {
        "changes": [{"name": "host", "before": "one", "after": "two"}],
        "secret": "changed",
    }
    record_setting(Session(), SettingEvent("mail_changed", actor), {"host": "one"}, {"host": "one"})
    assert len(added) == 1
    # Nor is what is stored of an encrypted one, which has parts.
    record_setting(
        Session(),
        SettingEvent("mail_changed", actor),
        {"password": None},
        {"password": {"ciphertext": "encrypted", "nonce": "n"}},
    )
    assert added[1].details == {"secret": "changed"}
