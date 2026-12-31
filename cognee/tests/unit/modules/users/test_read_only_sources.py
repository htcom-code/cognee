"""The accounts at data sources of somebody who was lowered to reading in their team.

The real app, database and syncs. Only the services are fakes.
"""

import base64
import importlib
from datetime import datetime, timezone
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.data.methods import create_authorized_dataset
from cognee.modules.integrations.mcp import integration as mcp_integration
from cognee.modules.integrations.mcp import link
from cognee.modules.integrations.mcp.known import suggest
from cognee.modules.integrations.mcp.wish import McpWish
from cognee.modules.integrations.models import McpSource
from cognee.modules.integrations.models.IntegrationCredential import IntegrationCredential
from cognee.modules.integrations.registry import supported_integrations
from cognee.modules.integrations.scheduled_sync import _sync
from cognee.modules.integrations.source_apps import load_source_apps
from cognee.modules.notifications.tools import describe_tool
from cognee.modules.users.methods import get_user
from cognee.modules.users.models import AccessEvent, User
from cognee.modules.users.tenants.methods import select_tenant
from cognee.tests.unit.modules.integrations.test_mcp_sources import ADDRESS, Wiki
from cognee.tests.unit.modules.users.test_api_keys import _create, _with_key
from cognee.tests.unit.modules.users.test_team_access import (
    MCP,
    _as,
    _isolated_db,
    _limit,
    client,
    second,
    team,
)

# The analysis is not started here: this stands in for it.
_remember = importlib.import_module("cognee.api.v1.remember.remember")
INTEGRATIONS = "/api/v1/integrations"


def _account(owner, provider, metadata, **more):
    fields = {
        "id": uuid4(),
        "user_id": owner.id,
        "provider": provider,
        # GitHub's is a number, and that of an MCP server names whose it is.
        "provider_account_id": str(uuid4().int),
        "ciphertext": b"x",
        "nonce": b"x",
        "status": "active",
        "provider_metadata": metadata,
    }
    return IntegrationCredential(**fields | more)


async def _keep(*rows):
    async with get_relational_engine().get_async_session() as session:
        session.add_all(rows)
        await session.commit()


@pytest.fixture
def wiki(monkeypatch):
    wiki = Wiki()
    monkeypatch.setenv("INTEGRATION_CREDENTIALS_KEY", base64.b64encode(b"0" * 32).decode())
    monkeypatch.setattr(link, "open_session", wiki.open)
    monkeypatch.setattr(mcp_integration, "decrypt_token_payload", lambda _: {"key": "good"})
    return wiki


@pytest.fixture
def dropbox(monkeypatch):
    async def get_token(*_, **__):
        return "token"

    adapter = importlib.import_module("cognee.modules.integrations.dropbox.adapter")
    monkeypatch.setattr(adapter, "access_token_for", get_token)
    return "dropbox", {"selected_folder_ids": ["id:abc"]}, []


@pytest.fixture
def mcp_source(client, wiki):  # noqa: F811
    """One where everybody connects their own account."""
    wish = McpWish(
        name="Wiki",
        image=None,
        address=ADDRESS,
        sign_in="key",
        whose="each",
        team_id=None,
        reach="read",
        asks=True,
        tools=[],
        said_reads=[],
        bring=suggest([describe_tool(one) for one in wiki.tools]),
    )
    source = McpSource(id=uuid4(), state="on", wish=wish.to_json(), changed_by="a@example.com")

    async def add():
        await _keep(source)
        await load_source_apps()

    provider = str(source.id)
    client.portal.call(add)
    return provider, {"dataset_name": "Wiki_me"}, wiki.calls


@pytest.fixture
def github(monkeypatch):
    """It has a sync of its own, which records no result with the account."""
    asked = []

    async def mint(installation):
        asked.append(installation)
        return "token", None

    async def list_repositories(_):
        return []

    sync = importlib.import_module("cognee.modules.integrations.github.sync")
    monkeypatch.setattr(sync, "mint_installation_token", mint)
    monkeypatch.setattr(sync, "list_installation_repositories", list_repositories)
    return "github", {"account_login": "harbor"}, asked


@pytest.mark.parametrize("kind", ["dropbox", "mcp_source", "github"])
@pytest.mark.parametrize("brought_before", [False, True])
def test_nothing_comes_for_who_only_reads(client, team, request, monkeypatch, kind, brought_before):  # noqa: F811
    provider, metadata, asked = request.getfixturevalue(kind)
    came = datetime(2026, 1, 1, tzinfo=timezone.utc)
    account = _account(
        team.member,
        provider,
        metadata,
        **({"last_synced_at": came, "sync_status": "ok"} if brought_before else {}),
    )
    client.portal.call(_keep, account)
    if brought_before:
        name = supported_integrations[provider].dataset_name(account)
        client.portal.call(create_authorized_dataset, name, team.member)

    def look():
        said = _as(client, team.member).get(f"{INTEGRATIONS}/sources").json()
        [source] = said["sources"]
        return said["mayWrite"], source["sync"]

    before = look()
    assert (before[0], before[1]["reason"]) == (True, None)
    assert before[1]["state"] == ("ok" if brought_before else "never")
    limited = _limit(client, team, team.owner, team.member, access="read")
    assert limited.status_code == 200, limited.text

    # Its time has come. This is not a crash of the scheduler.
    client.portal.call(_sync, account.id)

    # Refused before the service was asked, so that nothing counts as read or as tried.
    assert asked == []
    held_back = {**before[1], "state": "partly", "reason": "readsOnly"}
    assert look() == (False, held_back)
    member = _as(client, team.member)
    progress = member.get(f"{INTEGRATIONS}/{provider}/sync/progress").json()["latest"]
    assert (progress["state"], progress["reason"]) == ("failed", "reads_only")
    # Pressing for it, and changing the account, is refused at once.
    for method, path in (
        ("POST", f"/{provider}/sync"),
        ("PUT", f"/sources/{account.id}/schedule"),
        ("POST", f"/{provider}/authorize"),
        ("POST", f"/mcp/cards/{uuid4()}/account"),
        ("PUT", f"/mcp/cards/{uuid4()}/account"),
    ):
        refused = member.request(method, INTEGRATIONS + path, json={})
        assert refused.status_code == 403, path
        assert "read only" in refused.text

    # At once, without a sync in between.
    lifted = _limit(client, team, team.owner, team.member, access="write")
    assert lifted.status_code == 200, lifted.text
    assert look() == before
    remembered = []

    async def remember(*_, **values):
        remembered.append(values["dataset_name"])

    monkeypatch.setattr(_remember, "remember", remember)
    client.portal.call(_sync, account.id)
    assert asked or remembered
    if kind != "github":
        assert look()[1]["state"] == "ok"


@pytest.fixture
def told(monkeypatch):
    """Which accounts a service was told of that they ended."""
    told = []

    async def revoke(_, credential):
        told.append(credential.id)

    for kind in (type(supported_integrations["dropbox"]), mcp_integration.McpIntegration):
        monkeypatch.setattr(kind, "revoke_remote", revoke)
    return told


async def _status(account):
    async with get_relational_engine().get_async_session() as session:
        return (await session.get(IntegrationCredential, account.id)).status


async def _count_ended(person):
    async with get_relational_engine().get_async_session() as session:
        events = select(AccessEvent).where(
            AccessEvent.action == "mcp_source_disconnected", AccessEvent.actor_id == person.id
        )
        return len(list(await session.scalars(events)))


@pytest.mark.parametrize("way", ["dropbox", "mcp_source", "card"])
def test_who_only_reads_ends_their_own_account(client, team, request, told, way):  # noqa: F811
    provider, metadata, _ = request.getfixturevalue("mcp_source" if way == "card" else way)
    account = _account(team.member, provider, metadata)
    if way != "dropbox":
        account.provider_account_id = str(team.member.id)
    client.portal.call(_keep, account)
    dataset = client.portal.call(
        create_authorized_dataset,
        supported_integrations[provider].dataset_name(account),
        team.member,
    )
    path = f"{INTEGRATIONS}/{provider}/connection"
    if way == "card":
        path = f"{INTEGRATIONS}/mcp/cards/{provider}/account"
    key = _create(client, team.member)["key"]
    _limit(client, team, team.owner, team.member, access="read")

    # No key and no AI tool does it for them.
    assert _with_key(client, key)("DELETE", path).status_code == 403
    assert _as(client, team.member).delete(path, headers=MCP).status_code == 403
    if way != "card":
        # Refused before anything has ended.
        refused = client.delete(path, params={"delete_data": True})
        assert refused.status_code == 403
        assert "read only" in refused.text
    assert (client.portal.call(_status, account), told) == ("active", [])

    # As the page asks, which names it.
    ended = client.delete(path, params={"delete_data": False})
    assert ended.status_code == (204 if way == "card" else 200), ended.text
    assert (client.portal.call(_status, account), told) == ("revoked", [account.id])
    assert client.portal.call(_count_ended, team.member) == (0 if way == "dropbox" else 1)
    # What came stays, and they cannot connect it again.
    names = [one["id"] for one in client.get("/api/v1/datasets").json()]
    assert str(dataset.id) in names
    for method, route in (
        ("POST", f"/{provider}/authorize"),
        ("GET", "/dropbox/start"),
        ("POST", f"/mcp/cards/{provider}/account"),
    ):
        again = client.request(method, INTEGRATIONS + route, json={}, follow_redirects=False)
        assert (again.status_code, "read only" in again.text) == (403, True), route


@pytest.mark.parametrize("reads_where", ["they work", "the account belongs"])
def test_an_administrator_who_only_reads_changes_no_account_of_a_team(
    client,  # noqa: F811
    team,  # noqa: F811
    second,  # noqa: F811
    mcp_source,
    told,
    reads_where,
):
    provider, metadata, _ = mcp_source
    works, belongs = (team, second) if reads_where == "they work" else (second, team)

    async def give_to_team():
        async with get_relational_engine().get_async_session() as session:
            source = await session.get(McpSource, UUID(provider))
            source.wish = source.wish | {"whose": "team", "teamId": str(belongs.id)}
            await session.commit()

    client.portal.call(give_to_team)
    account = _account(
        belongs.owner,
        provider,
        metadata | {"connected_by": "a@example.com", "connected_at": "2026-12-31T00:00:00Z"},
        workspace_id=belongs.id,
        provider_account_id=str(belongs.id),
    )
    client.portal.call(_keep, account)
    administrator = team.member
    client.portal.call(select_tenant, administrator.id, works.id)
    _limit(client, team, team.owner, administrator, access="read")

    async def run_the_server():
        async with get_relational_engine().get_async_session() as session:
            person = await session.get(User, administrator.id)
            person.is_superuser = True
            await session.commit()
        return await get_user(administrator.id)

    connection, card = f"/{provider}/connection", f"/mcp/cards/{provider}/account"
    schedule = {"everyMinutes": None, "paused": True, "timezone": "UTC"}
    signed_in = _as(client, client.portal.call(run_the_server))

    def shown():
        """Whether the card is there, the account in the list, and the buttons on them."""
        cards = signed_in.get(INTEGRATIONS + "/mcp/cards").json()
        sources = signed_in.get(INTEGRATIONS + "/sources").json()
        assert cards["mayWrite"] == sources["mayWrite"]
        return (
            provider in [one["id"] for one in cards["cards"]],
            str(account.id) in [one["id"] for one in sources["sources"]],
            cards["mayWrite"],
        )

    # Where they may write now, nothing is shown that they could not change.
    assert shown() == ((True, True, False) if works is team else (False, False, True))
    for method, path, body in (
        ("DELETE", connection, None),
        ("DELETE", card, None),
        ("POST", card, {"reach": "read", "key": "good"}),
        ("PUT", card, {"reach": "read"}),
        ("POST", f"/{provider}/sync", None),
        ("PUT", f"/{provider}/resources", {"resourceIds": []}),
        ("PUT", f"/{provider}/sync/policy", {"intervalMinutes": 60}),
        ("DELETE", f"/{provider}/sync/policy", None),
        ("POST", f"/{provider}/sync/policy/pause", None),
        ("POST", f"/{provider}/sync/policy/resume", None),
        ("PUT", f"/sources/{account.id}/schedule", schedule),
    ):
        refused = signed_in.request(method, INTEGRATIONS + path, json=body)
        assert (refused.status_code, "read only" in refused.text) == (403, True), (path, refused)
    assert (client.portal.call(_status, account), told) == ("active", [])

    # It is the limit, and nothing else, that kept them from it.
    _limit(client, team, team.owner, administrator, access="write")
    signed_in = _as(client, client.portal.call(run_the_server))
    assert shown() == (True, True, True)
    ended = signed_in.delete(INTEGRATIONS + connection)
    assert ended.status_code == 200, ended.text
    assert client.portal.call(_status, account) == "revoked"


def test_who_only_reads_sets_no_schedule_and_may_wish(client, team):  # noqa: F811
    sources, usual = f"{INTEGRATIONS}/sources", {"everyMinutes": 60}
    assert _as(client, team.member).put(f"{sources}/usual", json=usual).status_code == 200
    _limit(client, team, team.owner, team.member, access="read")
    member = _as(client, team.member)
    assert member.put(f"{sources}/usual", json={"everyMinutes": 15}).status_code == 403
    assert member.get(sources).json()["usual"] == usual
    # That says nothing about the data of the team.
    asked = member.post(f"{sources}/wishes", json={"name": "Harbor Wiki"})
    assert asked.status_code == 200, asked.text
    (wish,) = asked.json()["wishes"]
    assert member.delete(f"{sources}/wishes/{wish['id']}").json()["wishes"] == []
