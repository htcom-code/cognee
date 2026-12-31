"""Services switched on, changed, stopped and asked for in the web UI.

Real router, settings and requests on one SQLite file. Only the services are not asked.
"""

import base64
import json
import os
from uuid import uuid4

import pytest
import pytest_asyncio
import yaml
from fastapi import Depends, FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

import cognee.modules.integrations.gmail
import cognee.modules.integrations.google_calendar
import cognee.modules.integrations.google_drive
import cognee.modules.integrations.notion
import cognee.modules.integrations.slack
from cognee.api.client import exception_handler as render_cognee_error
from cognee.api.v1.integrations.routers.get_integrations_router import get_integrations_router
from cognee.exceptions import CogneeApiError
from cognee.modules.integrations import app_checks, hidden_services, source_apps, source_requests
from cognee.modules.integrations.credentials import (
    REVOKED_BY_OWNER,
    REVOKED_BY_PROVIDER,
    revoke_credential_by_account,
    upsert_credential,
)
from cognee.modules.integrations.hidden_services import ServiceHiddenError, require_connectable
from cognee.modules.integrations.models.IntegrationCredential import IntegrationCredential
from cognee.modules.integrations.registry import supported_integrations
from cognee.modules.integrations.slack.slack_settings import slack_settings
from cognee.modules.integrations.source_apps import load_source_apps
from cognee.modules.notifications.models import Notice, NoticeDelivery, NotificationWay
from cognee.modules.users import server_settings
from cognee.modules.users.approval import history
from cognee.modules.users.approval.history import get_audit_record
from cognee.modules.users.connections.web_user import get_web_user
from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.models import AccessEvent, ServerSetting, SourceRequest, User

SOURCES = "/api/v1/integrations/sources"
VALUES = {"clientId": " my-app ", "secret": "s3cret"}


def _person(**values):
    user_id = uuid4()
    return User(
        id=user_id,
        email=f"{user_id}@example.com",
        hashed_password="x",
        is_active=True,
        is_verified=True,
        **{"is_superuser": False, **values},
    )


@pytest_asyncio.fixture
async def people(database, monkeypatch):
    tables = (AccessEvent, Notice, NoticeDelivery, NotificationWay, ServerSetting, SourceRequest)
    async with database.engine.begin() as connection:
        await connection.run_sync(
            Notice.metadata.create_all, tables=[one.__table__ for one in tables]
        )
    for module in (server_settings, source_requests, history):
        monkeypatch.setattr(module, "get_relational_engine", lambda: database)
    people = [_person(is_superuser=True), _person(), _person()]
    async with database.get_async_session() as session:
        session.add_all(people)
        await session.commit()
    return people


@pytest.fixture
def checked(monkeypatch):
    """What the services were asked. ``problem`` is what they answer."""

    class Checked(list):
        problem = None

    checked = Checked()

    async def check_app(app, values, addresses):
        checked.append((app, values, addresses))
        return checked.problem

    monkeypatch.setattr(source_apps, "check_app", check_app)
    return checked


@pytest_asyncio.fixture
async def act(database, people, checked, monkeypatch):
    """``act(person, method, path, body)``: a call of the administrator is one of person 0."""
    key = base64.b64encode(os.urandom(32)).decode()
    monkeypatch.setenv("INTEGRATION_CREDENTIALS_KEYS", json.dumps({"k1": key}))
    monkeypatch.setenv("INTEGRATION_CREDENTIALS_ACTIVE_KEY_ID", "k1")
    monkeypatch.setenv("LOGIN_UI_URL", "https://cognee.example/ui")
    monkeypatch.setenv(
        "LOGIN_REDIRECT_URI", "https://cognee.example/ui/api/v1/auth/provider-callback"
    )
    # What a test saves goes into the settings of the process.
    settings = {id(one.settings): one.settings for one in supported_integrations.values()}
    before = [(one, dict(one.__dict__)) for one in settings.values() if one is not None]
    for one, _ in before:
        for name in ("client_id", "client_secret", "redirect_uri", "frontend_base_url"):
            setattr(one, name, "")
        if hasattr(one, "signing_secret"):
            one.signing_secret = ""
    app, caller = FastAPI(), {}
    app.include_router(
        get_integrations_router(),
        prefix="/api/v1/integrations",
        dependencies=[Depends(load_source_apps)],
    )
    app.dependency_overrides[get_authenticated_user] = lambda: caller["is"]
    app.dependency_overrides[get_web_user] = lambda: caller["is"]
    app.add_exception_handler(CogneeApiError, render_cognee_error)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:

        async def act(person, method, path="", body=None):
            caller["is"] = people[person]
            return await client.request(method, SOURCES + path, json=body)

        yield act
    hidden_services._hidden.clear()
    for one, values in before:
        for name, value in values.items():
            setattr(one, name, value)


def _services(response):
    assert response.status_code == 200, response.text
    return {one["id"]: one for one in response.json()["services"]}


async def _all(database, table):
    async with database.get_async_session() as session:
        return list(await session.scalars(select(table)))


@pytest.mark.asyncio
async def test_one_app_switches_all_services_of_google_on(act, checked, database):
    app = (await act(0, "GET", "/services/gmail/app")).json()
    assert [one["id"] for one in app["sharedWith"]] == ["google_calendar", "google_drive"] or [
        one["id"] for one in app["sharedWith"]
    ] == ["google_drive", "google_calendar"]
    assert sorted(app["returnAddresses"]) == [
        f"https://cognee.example/ui/api/v1/integrations/{one}/callback"
        for one in ("gmail", "google_calendar", "google_drive")
    ]
    assert app["fields"] == [
        {"id": "clientId", "value": None, "isSet": False},
        {"id": "secret", "value": None, "isSet": False},
    ]
    assert app["changed"] is None

    services = _services(await act(0, "PUT", "/services/gmail/app", VALUES))
    on = {key for key, one in services.items() if one["on"]}
    assert on == {"gmail", "google_drive", "google_calendar"}
    (asked,) = checked
    assert asked[:2] == ("google", {"client_id": "my-app", "secret": "s3cret"})

    drive = supported_integrations["google_drive"]
    assert "client_id=my-app" in drive.authorize_url("x")
    assert "google_drive%2Fcallback" in drive.authorize_url("x")
    assert drive.frontend_base_url() == "https://cognee.example/ui"

    answer = await act(0, "GET", "/services/google_drive/app")
    assert "s3cret" not in answer.text
    app = answer.json()
    assert app["fields"][0] == {"id": "clientId", "value": "my-app", "isSet": True}
    assert app["fields"][1] == {"id": "secret", "value": None, "isSet": True}
    assert app["changed"]["byEmail"]
    (stored,) = await _all(database, ServerSetting)
    assert "s3cret" not in json.dumps(stored.value)
    (event,) = await _all(database, AccessEvent)
    assert event.action == "source_app_changed"
    assert event.details["subject"] == "Gmail, Google Calendar, Google Drive"
    assert "client_id" in [one["name"] for one in event.details["changes"]]
    assert event.details["secret"] == "changed" and "s3cret" not in json.dumps(event.details)


@pytest.mark.asyncio
async def test_what_the_service_refuses_is_not_saved(act, checked, database, monkeypatch):
    async def code(body=VALUES):
        answer = await act(0, "PUT", "/services/notion/app", body)
        assert answer.status_code == 409, answer.text
        return answer.json()["code"]

    checked.problem = "wrong_values"
    assert await code() == "wrong_values"
    assert await code({"clientId": "only"}) == "incomplete"
    monkeypatch.delenv("INTEGRATION_CREDENTIALS_KEYS")
    monkeypatch.delenv("INTEGRATION_CREDENTIALS_KEY", raising=False)
    assert await code() == "cannot_keep"
    monkeypatch.delenv("LOGIN_REDIRECT_URI")
    assert await code() == "no_address"
    assert await _all(database, ServerSetting) == []


@pytest.mark.asyncio
async def test_a_change_keeps_what_is_left_out(act, checked):
    await act(0, "PUT", "/services/notion/app", VALUES)
    await act(0, "PUT", "/services/notion/app", {"clientId": "other"})
    assert checked[-1][1] == {"client_id": "other", "secret": "s3cret"}


@pytest.mark.asyncio
async def test_what_was_saved_wins_over_the_environment_also_when_stopped(
    act, people, database, monkeypatch
):
    settings = supported_integrations["notion"].settings
    for name in ("client_id", "client_secret", "redirect_uri", "frontend_base_url"):
        monkeypatch.setattr(settings, name, "from-the-environment")
    assert _services(await act(1, "GET"))["notion"]["on"]
    account = IntegrationCredential(
        user_id=people[1].id,
        provider="notion",
        provider_account_id="a",
        ciphertext=b"x",
        nonce=b"x",
        status="active",
    )
    async with database.get_async_session() as session:
        session.add(account)
        await session.commit()
    assert _services(await act(0, "GET"))["notion"]["accounts"] == 1

    notion = _services(await act(0, "DELETE", "/services/notion/app"))["notion"]
    assert (notion["on"], notion["accounts"]) == (False, 0)
    # As a server that starts again reads it.
    monkeypatch.setattr(settings, "client_id", "from-the-environment")
    monkeypatch.setattr(settings, "client_secret", "from-the-environment")
    answer = await act(1, "GET")
    assert not _services(answer)["notion"]["on"]
    (source,) = answer.json()["sources"]
    assert source["ended"]["by"] == "server"
    assert [one.action for one in await _all(database, AccessEvent)] == ["source_app_stopped"]
    app = (await act(0, "GET", "/services/notion/app")).json()
    assert not any(one["isSet"] for one in app["fields"])


@pytest.mark.asyncio
async def test_a_lost_key_switches_off_that_service_only(act, monkeypatch):
    settings = supported_integrations["notion"].settings
    for name in ("client_id", "client_secret", "redirect_uri", "frontend_base_url"):
        monkeypatch.setattr(settings, name, "from-the-environment")
    await act(0, "PUT", "/services/gmail/app", VALUES)
    key = base64.b64encode(os.urandom(32)).decode()
    monkeypatch.setenv("INTEGRATION_CREDENTIALS_KEYS", json.dumps({"k2": key}))
    monkeypatch.setenv("INTEGRATION_CREDENTIALS_ACTIVE_KEY_ID", "k2")
    services = _services(await act(1, "GET"))
    assert (services["gmail"]["on"], services["notion"]["on"]) == (False, True)


@pytest.mark.asyncio
async def test_asking_and_the_answers(act, people, database):
    asked = await act(1, "POST", "/services/gmail/requests", {"message": " For the reports. "})
    mine = _services(asked)["gmail"]["mine"]
    assert (mine["state"], mine["reason"]) == ("waiting", None)
    assert (await act(1, "POST", "/services/gmail/requests", {})).status_code == 409
    await act(2, "POST", "/services/google_drive/requests", {})
    await act(2, "POST", "/services/notion/requests", {})

    services = _services(await act(0, "GET"))
    (asker,) = services["gmail"]["askers"]
    assert (asker["email"], asker["message"]) == (people[1].email, "For the reports.")
    # Nobody else sees who asks.
    assert _services(await act(1, "GET"))["google_drive"]["askers"] == []

    notion = services["notion"]["askers"][0]["id"]
    rejected = {"reason": "We use the wiki."}
    assert (await act(1, "POST", f"/requests/{notion}/reject", rejected)).status_code == 403
    for _ in range(2):
        services = _services(await act(0, "POST", f"/requests/{notion}/reject", rejected))
        assert services["notion"]["askers"] == []
    mine = _services(await act(2, "GET"))["notion"]["mine"]
    assert (mine["state"], mine["reason"]) == ("rejected", "We use the wiki.")
    # Somebody else's request is not theirs to put away.
    await act(1, "DELETE", f"/requests/{notion}")
    assert _services(await act(2, "GET"))["notion"]["mine"]
    assert _services(await act(2, "DELETE", f"/requests/{notion}"))["notion"]["mine"] is None

    # One app answers those who wait for any of its services.
    services = _services(await act(0, "PUT", "/services/google_calendar/app", VALUES))
    assert services["gmail"]["askers"] == services["google_drive"]["askers"] == []
    assert _services(await act(1, "GET"))["gmail"]["mine"] is None
    assert (await act(1, "POST", "/services/gmail/requests", {})).status_code == 409

    actions = [one.action for one in await _all(database, AccessEvent)]
    assert sorted(actions) == [
        "source_accepted",
        "source_accepted",
        "source_app_changed",
        "source_rejected",
        "source_requested",
        "source_requested",
        "source_requested",
    ]
    record = await get_audit_record(
        people[0], tenant_id=None, kind="connection", account="", after=None, limit=50
    )
    shown = [(one["action"], one["subject"], one["details"]) for one in record["rows"]]
    assert ("source_requested", "Gmail", {"reason": "For the reports."}) in shown
    refused = {"to": people[2].email, "reason": "We use the wiki."}
    assert ("source_rejected", "Notion", refused) in shown
    assert ("source_accepted", "Gmail", {"to": people[1].email}) in shown
    notices = await _all(database, Notice)
    assert sorted(one.event for one in notices) == ["requestAnswered"] * 3 + ["sourceRequest"] * 3
    answers = {one.details["answer"] for one in notices if one.event == "requestAnswered"}
    assert answers == {"source", "sourceRefused"}


@pytest.mark.asyncio
async def test_taking_a_request_back(act, database):
    asked = await act(1, "POST", "/services/slack/requests", {})
    request = _services(asked)["slack"]["mine"]["id"]
    assert _services(await act(1, "DELETE", f"/requests/{request}"))["slack"]["mine"] is None
    actions = [one.action for one in await _all(database, AccessEvent)]
    assert actions == ["source_requested", "source_withdrawn"]


@pytest.mark.asyncio
async def test_only_administrators_change_an_app(act, checked):
    assert (await act(1, "GET", "/services/notion/app")).status_code == 403
    assert (await act(1, "PUT", "/services/notion/app", VALUES)).status_code == 403
    assert (await act(1, "DELETE", "/services/notion/app")).status_code == 403
    assert (await act(0, "GET", "/services/nothing/app")).status_code == 404
    # Only a link between a person and their Slack account, and no service of its own.
    assert (await act(0, "GET", "/services/slack_member/app")).status_code == 404
    assert checked == []


async def _connect(person):
    await upsert_credential(
        provider="notion",
        user_id=person.id,
        provider_account_id="a1",
        token_payload={"access_token": "t"},
    )


@pytest.mark.asyncio
async def test_a_hidden_service_takes_nobody_new(act, people, database):
    await act(0, "PUT", "/services/notion/app", VALUES)
    await _connect(people[1])
    assert not any(one["hidden"] for one in _services(await act(1, "GET")).values())
    assert (await act(1, "PUT", "/services/notion/hidden", {"hidden": True})).status_code == 403
    assert (await act(0, "PUT", "/services/nothing/hidden", {"hidden": True})).status_code == 404
    for _ in range(2):
        services = _services(await act(0, "PUT", "/services/notion/hidden", {"hidden": True}))
    assert [key for key, one in services.items() if one["hidden"]] == ["notion"]
    assert (services["notion"]["on"], services["notion"]["accounts"]) == (True, 1)

    # Who has an account keeps it, and can sign in to it again.
    answer = (await act(1, "GET")).json()
    assert [one["ended"] for one in answer["sources"]] == [None]
    assert (await act(1, "POST", "/../notion/authorize")).status_code == 200
    for method, path in (("POST", "/../notion/authorize"), ("GET", "/../notion/start")):
        refused = await act(2, method, path)
        assert (refused.status_code, refused.json()["code"]) == (409, "hidden")
    refused = await act(2, "POST", "/services/notion/requests", {})
    assert (refused.status_code, refused.json()["code"]) == (409, "hidden")
    # The link between a person and their Slack account is no data source.
    await act(0, "PUT", "/services/slack/hidden", {"hidden": True})
    await require_connectable("slack_member", people[2].id)

    services = _services(await act(0, "PUT", "/services/notion/hidden", {"hidden": False}))
    assert [key for key, one in services.items() if one["hidden"]] == ["slack"]
    assert (await act(2, "POST", "/../notion/authorize")).status_code == 200
    events = [
        (one.action, one.details["subject"])
        for one in await _all(database, AccessEvent)
        if one.action in ("source_hidden", "source_shown")
    ]
    assert events == [
        ("source_hidden", "Notion"),
        ("source_hidden", "Slack"),
        ("source_shown", "Notion"),
    ]


@pytest.mark.asyncio
async def test_a_sign_in_that_was_under_way_adds_no_account(act, people):
    """``authorize`` cannot know yet which account it will be."""
    await _connect(people[1])
    await act(0, "PUT", "/services/notion/hidden", {"hidden": True})
    await require_connectable("notion", people[1].id, "a1")
    with pytest.raises(ServiceHiddenError):
        await require_connectable("notion", people[1].id, "a2")
    # One that the service ended is signed in to again, one that the person ended is not.
    await revoke_credential_by_account("notion", "a1", revoked_by=REVOKED_BY_PROVIDER)
    await require_connectable("notion", people[1].id, "a1")
    await _connect(people[1])
    await revoke_credential_by_account("notion", "a1", revoked_by=REVOKED_BY_OWNER)
    with pytest.raises(ServiceHiddenError):
        await require_connectable("notion", people[1].id, "a1")


@pytest.mark.asyncio
async def test_requests_for_a_hidden_service_wait_until_it_is_shown(act, database):
    await act(1, "POST", "/services/gmail/requests", {})
    await act(2, "POST", "/services/google_drive/requests", {})
    await act(0, "PUT", "/services/gmail/hidden", {"hidden": True})
    services = _services(await act(0, "PUT", "/services/gmail/app", VALUES))
    assert (len(services["gmail"]["askers"]), services["google_drive"]["askers"]) == (1, [])
    services = _services(await act(0, "PUT", "/services/gmail/hidden", {"hidden": False}))
    assert services["gmail"]["askers"] == []
    actions = [one.action for one in await _all(database, AccessEvent)]
    assert actions.count("source_accepted") == 2


def test_every_service_has_an_app_that_can_be_set():
    import cognee.api.client

    for key, one in source_apps.list_services().items():
        assert one.settings is not None, key
        assert one.app_key in source_apps._CONSOLES and one.app_key in app_checks._CHECKS, key
        required = set(one.required_settings) - {"redirect_uri", "frontend_base_url"}
        assert required <= {source_apps._FIELDS[name] for name in source_apps._fields_of(one)}, key


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("app", "status", "answer", "problem"),
    [
        ("slack", 200, {"ok": False, "error": "invalid_client_id"}, "wrong_client"),
        ("slack", 200, {"ok": False, "error": "bad_client_secret"}, "wrong_secret"),
        ("slack", 200, {"ok": False, "error": "ratelimited"}, "no_answer"),
        ("slack", 200, {"ok": False, "error": "invalid_auth"}, None),
        ("notion", 401, {"error": "invalid_client"}, "wrong_values"),
        ("notion", 400, {"error": "invalid_grant"}, None),
        ("linear", 400, {"error": "invalid_client"}, "wrong_values"),
        ("linear", 503, {}, "no_answer"),
        (
            "dropbox",
            400,
            {"error": "invalid_client: Invalid client_id or client_secret"},
            "wrong_values",
        ),
        ("dropbox", 400, {"error": "invalid_grant"}, None),
    ],
)
async def test_how_a_refusal_is_read(monkeypatch, app, status, answer, problem):
    async def post(*args, **kwargs):
        return status, answer

    monkeypatch.setattr(app_checks, "_post", post)
    values = {"client_id": "a", "secret": "b"}
    assert await app_checks.check_app(app, values, ["https://cognee.example/x"]) == problem


@pytest.mark.asyncio
async def test_the_values_of_github_have_to_be_of_one_app(monkeypatch):
    from cognee.modules.integrations.github import app_auth

    found = {"slug": "my-app", "client_id": "a"}

    async def as_login(*args):
        return None

    async def fetch_app(app_id, private_key):
        if private_key == "no key":
            raise ValueError
        return found if app_id == "1" else None

    monkeypatch.setattr(app_checks, "_check_as_login", as_login)
    monkeypatch.setattr(app_auth, "fetch_app", fetch_app)

    async def check(**changed):
        values = {
            "client_id": "a",
            "secret": "b",
            "app_number": "1",
            "app_name": "my-app",
            "private_key": "k",
            **changed,
        }
        return await app_checks.check_app("github", values, ["https://cognee.example/x"])

    assert await check() is None
    for changed in (
        {"app_name": "other"},
        {"client_id": "other"},
        {"app_number": "2"},
        {"private_key": "no key"},
    ):
        assert await check(**changed) == "wrong_key", changed


@pytest.mark.asyncio
async def test_what_is_no_rsa_key_is_told_apart():
    from cognee.modules.integrations.github.app_auth import fetch_app

    with pytest.raises(ValueError):
        await fetch_app("1", "not a key")


SLACK = "/services/slack/app"


@pytest.mark.asyncio
async def test_the_signing_secret_of_slack_can_come_later(act, checked, database):
    app = (await act(0, "GET", SLACK)).json()
    assert [one["id"] for one in app["fields"]] == ["clientId", "secret", "signingSecret"]
    assert _services(await act(0, "PUT", SLACK, VALUES))["slack"]["on"]
    assert slack_settings.signing_secret == ""
    assert (await act(1, "GET", "/slack")).json() == {"hears": False, "linked": False}

    answer = await act(0, "PUT", SLACK, {"signingSecret": "s1gning"})
    assert _services(answer)["slack"]["on"]
    assert checked[-1][1] == {
        "client_id": "my-app",
        "secret": "s3cret",
        "signing_secret": "s1gning",
    }
    assert slack_settings.signing_secret == "s1gning"
    assert (await act(1, "GET", "/slack")).json()["hears"]
    answer = await act(0, "GET", SLACK)
    assert answer.json()["fields"][2] == {"id": "signingSecret", "value": None, "isSet": True}
    written = answer.text + json.dumps(
        [one.value for one in await _all(database, ServerSetting)]
        + [one.details for one in await _all(database, AccessEvent)]
    )
    assert "s1gning" not in written
    record = await _all(database, AccessEvent)
    names = {change["name"] for one in record for change in one.details.get("changes", [])}
    assert not any("signing" in name for name in names)

    # Alone it is no app.
    await act(0, "DELETE", SLACK)
    assert slack_settings.signing_secret == ""
    assert (await act(1, "GET", "/slack")).status_code == 404
    refused = await act(0, "PUT", SLACK, {"signingSecret": "s1gning"})
    assert (refused.status_code, refused.json()["code"]) == (409, "incomplete")


@pytest.mark.asyncio
async def test_where_the_signing_secret_counts_from(act, database, monkeypatch):
    async def start_again():
        monkeypatch.setattr(slack_settings, "signing_secret", "from-the-environment")
        await load_source_apps()
        return slack_settings.signing_secret

    await act(0, "PUT", SLACK, VALUES)
    # The app was saved here without one, so the one of the environment is not of this app.
    assert await start_again() == ""
    await act(0, "PUT", SLACK, {"signingSecret": "s1gning"})
    assert await start_again() == "s1gning"

    # An app that was saved before the page asked for it.
    async with database.get_async_session() as session:
        stored = await session.get(ServerSetting, source_apps.SOURCE_APPS_SETTING)
        old = {key: one for key, one in stored.value["slack"].items() if key != "signing_secret"}
        stored.value = {**stored.value, "slack": old}
        await session.commit()
    assert await start_again() == "from-the-environment"


@pytest.mark.asyncio
async def test_the_manifest_has_the_addresses_of_the_server(act, monkeypatch):
    app = (await act(0, "GET", SLACK)).json()
    manifest = yaml.safe_load(app["manifest"])
    assert manifest["oauth_config"]["redirect_urls"] == app["returnAddresses"]
    base = "https://cognee.example/ui/api/v1/slack"
    settings = manifest["settings"]
    assert settings["event_subscriptions"]["request_url"] == f"{base}/events"
    assert settings["interactivity"]["request_url"] == f"{base}/interactive"
    assert "<" not in app["manifest"] and "# " not in app["manifest"]
    assert (await act(0, "GET", "/services/notion/app")).json()["manifest"] is None
    monkeypatch.delenv("LOGIN_REDIRECT_URI")
    assert (await act(0, "GET", SLACK)).json()["manifest"] is None


async def _wishes(answer):
    assert answer.status_code == 200, answer.text
    return [(one["name"], one["message"], one["email"]) for one in answer.json()["wishes"]]


@pytest.mark.asyncio
async def test_wishing_for_a_service(act, people, database):
    asked = await act(1, "POST", "/wishes", {"name": " Harbor Wiki ", "message": "The manuals."})
    assert await _wishes(asked) == [("Harbor Wiki", "The manuals.", None)]
    await act(2, "POST", "/wishes", {"name": "Valley", "message": "  "})
    await act(0, "POST", "/wishes", {"name": "Mine"})
    assert await _wishes(await act(2, "GET")) == [("Valley", None, None)]
    assert await _wishes(await act(0, "GET")) == [
        ("Harbor Wiki", "The manuals.", people[1].email),
        ("Valley", None, people[2].email),
        ("Mine", None, None),
    ]
    for name in ("", "   ", "x" * 81):
        assert (await act(1, "POST", "/wishes", {"name": name})).status_code == 422

    (first, second, _) = (await act(0, "GET")).json()["wishes"]
    # That of somebody else is nobody's business but an administrator's.
    await act(1, "DELETE", f"/wishes/{second['id']}")
    assert len(await _wishes(await act(0, "GET"))) == 3
    assert await _wishes(await act(1, "DELETE", f"/wishes/{first['id']}")) == []
    left = await _wishes(await act(0, "DELETE", f"/wishes/{second['id']}"))
    assert left == [("Mine", None, None)]
    assert await _wishes(await act(2, "GET")) == []

    events = [(one.action, one.details["subject"]) for one in await _all(database, AccessEvent)]
    assert events == [
        ("source_requested", "Harbor Wiki"),
        ("source_requested", "Valley"),
        ("source_requested", "Mine"),
        ("source_withdrawn", "Harbor Wiki"),
    ]
    notices = await _all(database, Notice)
    assert [one.event for one in notices] == ["sourceRequest"] * 3
    told = {one.details["tool"]: one.details["message"] for one in notices}
    assert told["Harbor Wiki"] == "The manuals."
