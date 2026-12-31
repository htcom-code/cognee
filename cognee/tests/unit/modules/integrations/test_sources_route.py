"""All connected accounts in one answer, and the schedule of one of them.

Real router, credentials, policies and datasets on one SQLite file; only the provider is fake.
"""

from datetime import datetime, timezone
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from pydantic_settings import SettingsConfigDict

from cognee.api.client import exception_handler as render_cognee_error
from cognee.api.v1.integrations.routers.get_integrations_router import get_integrations_router
from cognee.exceptions import CogneeApiError
from cognee.modules.integrations.base import IntegrationSettings, OAuthIntegration
from cognee.modules.integrations.ingestion import exclusive_sync
from cognee.modules.integrations.models.IntegrationCredential import IntegrationCredential
from cognee.modules.integrations.registry import supported_integrations, use_integration
from cognee.modules.integrations.slack.adapter import SlackIntegration
from cognee.modules.integrations.sync_policy import SyncPolicy, pause_sync_policy, save_sync_policy
from cognee.modules.integrations.sync_progress import SyncProgressReporter, track_sync
from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.models import Tenant, User

SOURCES = "/api/v1/integrations/sources"


class _Settings(IntegrationSettings):
    model_config = SettingsConfigDict(env_prefix="FAKE_", extra="ignore")


class _OtherSettings(IntegrationSettings):
    model_config = SettingsConfigDict(env_prefix="OTHER_", extra="ignore")


class _Fake(OAuthIntegration):
    provider = "fake_files"
    display_name = "Fake Files"
    settings_cls = _Settings
    resource_selection_key = "folders"

    def authorize_url(self, state):
        return "https://fake.example"

    async def exchange_code(self, code):
        return {}

    def parse_installation(self, token_response):
        raise NotImplementedError

    def frontend_base_url(self):
        return ""


class _NotRegistered(_Fake):
    provider = "other"
    display_name = "OtherHub"
    settings_cls = _OtherSettings
    resource_selection_key = None


class _OnlyAPerson(_Fake):
    provider = "member"
    fills_dataset = False


def _person():
    user_id = uuid4()
    return User(
        id=user_id,
        email=f"{user_id}@example.com",
        hashed_password="x",
        is_active=True,
        is_verified=True,
        is_superuser=False,
    )


def _account(user, provider="fake_files", **values):
    return IntegrationCredential(
        **{
            "user_id": user.id,
            "provider": provider,
            "provider_account_id": str(uuid4()),
            "ciphertext": b"x",
            "nonce": b"x",
            "status": "active",
            **values,
        }
    )


@pytest_asyncio.fixture
async def person(database):
    person = _person()
    async with database.get_async_session() as session:
        session.add(person)
        await session.commit()
    return person


@pytest.fixture
def add(database):
    async def add(*rows):
        async with database.get_async_session() as session:
            session.add_all(rows)
            await session.commit()
        return rows[0]

    return add


@pytest_asyncio.fixture
async def http(database, person, monkeypatch):
    monkeypatch.setenv("INTEGRATION_CREDENTIALS_KEYS", "{}")
    for name in ("CLIENT_ID", "CLIENT_SECRET", "REDIRECT_URI", "FRONTEND_BASE_URL"):
        monkeypatch.setenv(f"FAKE_{name}", "x")
    monkeypatch.setenv("OTHER_CLIENT_ID", "x")
    monkeypatch.setenv("OTHER_REDIRECT_URI", "x")
    app = FastAPI()
    app.include_router(get_integrations_router(), prefix="/api/v1/integrations")
    app.dependency_overrides[get_authenticated_user] = lambda: person
    app.add_exception_handler(CogneeApiError, render_cognee_error)
    before = dict(supported_integrations)
    supported_integrations.clear()
    for one in (_Fake(), _NotRegistered(), _OnlyAPerson()):
        use_integration(one)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield client
    supported_integrations.clear()
    supported_integrations.update(before)


@pytest.mark.asyncio
async def test_all_services_are_there_whether_they_are_on_or_not(http, person, add, monkeypatch):
    def service(key, name, on, accounts=None):
        return {
            "id": key,
            "name": name,
            "on": on,
            "hidden": False,
            "mine": None,
            "askers": [],
            "accounts": accounts,
        }

    assert (await http.get(SOURCES)).json() == {
        "services": [
            service("fake_files", "Fake Files", True),
            service("other", "OtherHub", False),
        ],
        "sources": [],
        "usual": None,
        "wishes": [],
        "administers": False,
        "mayWrite": True,
    }
    person.is_superuser = True
    stranger = _person()
    await add(stranger, _account(stranger), _account(stranger, status="revoked"))
    # Without a key no token can be stored, whatever the service.
    monkeypatch.delenv("INTEGRATION_CREDENTIALS_KEYS")
    monkeypatch.delenv("INTEGRATION_CREDENTIALS_KEY", raising=False)
    answer = (await http.get(SOURCES)).json()
    assert answer["administers"]
    assert answer["services"] == [
        service("fake_files", "Fake Files", False, 1),
        service("other", "OtherHub", False, 0),
    ]


def test_every_service_names_settings_it_has():
    for one in supported_integrations.values():
        assert set(one.required_settings) <= set(one.settings_cls.model_fields), one.provider


@pytest.mark.asyncio
async def test_accounts_of_the_person_with_the_ended_ones(http, person, add):
    stranger = _person()
    now = datetime.now(timezone.utc)
    await add(stranger, _account(stranger))
    await add(_account(person, "member"))
    working = await add(
        _account(
            person,
            account_label="me@example.com",
            sync_status="degraded",
            last_synced_at=now,
            provider_metadata={
                "folders": ["a", "b"],
                "last_sync_counts": {"failed_rate_limit": 1, "failed_auth": 1},
            },
        )
    )
    ended = await add(
        _account(person, "other", status="revoked", revoked_at=now, revoked_by="provider")
    )

    sources = {one["id"]: one for one in (await http.get(SOURCES)).json()["sources"]}

    assert set(sources) == {str(working.id), str(ended.id)}
    one = sources[str(working.id)]
    assert (one["account"], one["hasParts"], one["chosen"]) == ("me@example.com", True, 2)
    # The reason somebody can do something about comes before a wait.
    assert (one["sync"]["state"], one["sync"]["reason"]) == ("partly", "reconnect")
    assert one["schedule"] == {
        "everyMinutes": None,
        "paused": False,
        "nextAt": None,
        "asUsual": True,
    }
    # Synced before there were numbers to show.
    assert one["sync"]["counts"] is None and one["sync"]["progress"] is None
    assert one["dataset"] is None and one["items"] is None and one["ended"] is None
    assert sources[str(ended.id)]["ended"]["by"] == "service"

    with exclusive_sync("fake_files", working.provider_account_id):
        answer = (await http.get(SOURCES)).json()["sources"]
    assert "syncing" in [one["sync"]["state"] for one in answer]


async def _put(http, source, minutes, paused=False, **more):
    body = {"everyMinutes": minutes, "paused": paused, **more}
    return await http.put(f"{SOURCES}/{source.id}/schedule", json=body)


def _schedule(response):
    assert response.status_code == 200, response.text
    (one,) = response.json()["sources"]
    return one["schedule"]["everyMinutes"], one["schedule"]["paused"], one["schedule"]["nextAt"]


@pytest.mark.asyncio
async def test_schedule_of_one_account(http, person, add):
    source = await add(_account(person))
    minutes, paused, next_at = _schedule(await _put(http, source, 60, timezone="Asia/Seoul"))
    assert (minutes, paused) == (60, False) and next_at
    assert _schedule(await _put(http, source, 60, paused=True)) == (60, True, None)
    # By request only, first paused and then not: never a next time.
    assert _schedule(await _put(http, source, None, paused=True)) == (None, True, None)
    assert _schedule(await _put(http, source, None)) == (None, False, None)
    assert (await _put(http, source, 7)).status_code == 400


@pytest.mark.asyncio
async def test_an_own_schedule_overrides_the_default_and_keeps_its_days(http, person, add):
    source = await add(_account(person))
    await save_sync_policy(
        person, person.id, SyncPolicy(interval_minutes=1440, weekdays=(0, 1), timezone="Asia/Seoul")
    )
    assert _schedule(await http.get(SOURCES))[0] == 1440
    assert _schedule(await _put(http, source, None)) == (None, False, None)
    await _put(http, source, 60)
    account = {"account_id": source.provider_account_id}
    policy = (await http.get("/api/v1/integrations/fake_files/sync/policy", params=account)).json()
    assert (policy["level"], policy["weekdays"], policy["timezone"]) == (
        "connection",
        [0, 1],
        "Asia/Seoul",
    )
    # A paused default holds it whatever its own policy says.
    await pause_sync_policy(person, person.id)
    assert (await _put(http, source, 60)).status_code == 409


@pytest.mark.asyncio
async def test_only_a_connected_account_of_the_person_has_a_schedule(http, person, add):
    stranger = _person()
    theirs = _account(stranger)
    await add(stranger, theirs)
    ended = await add(_account(person, status="revoked"))
    assert (await _put(http, theirs, 60)).status_code == 404
    assert (await _put(http, ended, 60)).status_code == 404


@pytest.mark.asyncio
async def test_what_the_last_sync_did(http, person, add):
    counts = {"scanned": 9, "changed": 2, "same": 4, "gone": 1, "failed": 1}
    counts |= {"skipped": 5, "skipped_unchanged": 3}
    await add(_account(person, sync_status="ok", provider_metadata={"last_sync_counts": counts}))
    (one,) = (await http.get(SOURCES)).json()["sources"]
    assert one["sync"]["counts"] == {"changed": 2, "same": 4, "gone": 1, "skipped": 2, "failed": 1}


@pytest.mark.asyncio
async def test_a_service_that_does_not_count_everything(http, person, add):
    counts = {"changed": 2, "same": 1, "skipped": 0, "failed": 0}
    await add(_account(person, sync_status="ok", provider_metadata={"last_sync_counts": counts}))
    (one,) = (await http.get(SOURCES)).json()["sources"]
    assert one["sync"]["counts"]["gone"] is None


@pytest.mark.asyncio
async def test_how_far_a_sync_is(http, person, add, monkeypatch):
    monkeypatch.setattr(SyncProgressReporter, "_publish", AsyncMock())
    source = await add(_account(person))

    async def sync():
        (one,) = (await http.get(SOURCES)).json()["sources"]
        return one["sync"]["state"], one["sync"]["progress"]

    async with track_sync("fake_files", source) as run:
        assert await sync() == ("syncing", {"phase": "checking", "completed": None, "total": None})
        await run.report(phase="processing", completed=3, total=8, unit="scopes")
        assert await sync() == ("syncing", {"phase": "processing", "completed": 3, "total": 8})
    assert await sync() == ("never", None)


async def _put_usual(http, minutes, **more):
    return await http.put(f"{SOURCES}/usual", json={"everyMinutes": minutes, **more})


@pytest.mark.asyncio
async def test_the_usual_schedule_moves_all_that_have_none_of_their_own(http, person, add):
    follows, own = await add(_account(person)), await add(_account(person))
    assert (await _put(http, own, 240)).status_code == 200

    async def shown(answer):
        assert answer.status_code == 200, answer.text
        body = answer.json()
        schedules = {one["id"]: one["schedule"] for one in body["sources"]}
        return body["usual"], *(
            (schedules[str(one.id)]["everyMinutes"], schedules[str(one.id)]["asUsual"])
            for one in (follows, own)
        )

    answer = await _put_usual(http, 60, timezone="Asia/Seoul")
    assert await shown(answer) == ({"everyMinutes": 60}, (60, True), (240, False))
    assert (await _put_usual(http, 7)).status_code == 400
    # By request only is a choice, and not the same as none.
    answer = await _put_usual(http, None)
    assert await shown(answer) == ({"everyMinutes": None}, (None, True), (240, False))
    await _put_usual(http, 120)
    policy = (await http.get("/api/v1/integrations/sync/policy")).json()
    assert policy["timezone"] == "Asia/Seoul"

    # Twice is no mistake: the second time there is nothing to give up.
    for _ in range(2):
        answer = await _put(http, own, 15, asUsual=True)
        assert await shown(answer) == ({"everyMinutes": 120}, (120, True), (120, True))
    # A pause of one account is kept in a schedule of its own.
    assert (await _put(http, own, 15, paused=True, asUsual=True)).status_code == 400


@pytest.mark.asyncio
async def test_an_account_of_a_team_never_goes_with_the_usual_schedule(http, person, add):
    team = Tenant(id=uuid4(), name="Harbor", owner_id=person.id)
    await add(team)
    account = await add(_account(person, workspace_id=team.id))
    await _put_usual(http, 60)
    (one,) = (await http.get(SOURCES)).json()["sources"]
    assert (one["schedule"]["everyMinutes"], one["schedule"]["asUsual"]) == (None, None)
    with_team_access = await _put(http, account, None, asUsual=True)
    assert with_team_access.status_code in (400, 403)


@pytest.mark.asyncio
async def test_slack_for_a_person(http, person, add, monkeypatch):
    slack = SlackIntegration()
    use_integration(slack)
    for name in ("client_id", "client_secret", "redirect_uri", "signing_secret"):
        monkeypatch.setattr(slack.settings, name, "")
    assert (await http.get(f"{SOURCES}/slack")).status_code == 404
    for name in slack.required_settings:
        monkeypatch.setattr(slack.settings, name, "x")
    monkeypatch.setenv("INTEGRATION_CREDENTIALS_KEYS", '{"k": "x"}')
    assert (await http.get(f"{SOURCES}/slack")).json() == {"hears": False, "linked": False}
    monkeypatch.setattr(slack.settings, "signing_secret", "x")
    await add(_account(person, "slack_member"))
    assert (await http.get(f"{SOURCES}/slack")).json() == {"hears": True, "linked": True}
