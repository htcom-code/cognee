"""The accounts at data sources of somebody who was lowered to reading in their team.

The real app, database and syncs. Only the services are fakes.
"""

import importlib
from uuid import uuid4

import pytest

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
from cognee.tests.unit.modules.integrations.test_mcp_sources import ADDRESS, Wiki
from cognee.tests.unit.modules.users.test_team_access import (
    _as,
    _isolated_db,
    _limit,
    client,
    team,
)

INTEGRATIONS = "/api/v1/integrations"


async def _keep(*rows):
    async with get_relational_engine().get_async_session() as session:
        session.add_all(rows)
        await session.commit()


@pytest.fixture
def wiki(monkeypatch):
    wiki = Wiki()
    monkeypatch.setattr(link, "open_session", wiki.open)
    monkeypatch.setattr(mcp_integration, "decrypt_token_payload", lambda _: {"key": "good"})
    return wiki


@pytest.fixture
def dropbox(monkeypatch):
    async def get_token(*_, **__):
        return "token"

    adapter = importlib.import_module("cognee.modules.integrations.dropbox.adapter")
    monkeypatch.setattr(adapter, "access_token_for", get_token)
    return "dropbox", {"selected_folder_ids": ["id:abc"]}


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
    return provider, {"dataset_name": "Wiki_me"}


@pytest.mark.parametrize("kind", ["dropbox", "mcp_source"])
@pytest.mark.parametrize("brought_before", [False, True])
def test_nothing_comes_for_who_only_reads(client, team, wiki, request, kind, brought_before):  # noqa: F811
    provider, metadata = request.getfixturevalue(kind)
    account = IntegrationCredential(
        id=uuid4(),
        user_id=team.member.id,
        provider=provider,
        provider_account_id=str(uuid4()),
        ciphertext=b"x",
        nonce=b"x",
        status="active",
        provider_metadata=metadata,
    )
    client.portal.call(_keep, account)
    if brought_before:
        name = supported_integrations[provider].dataset_name(account)
        client.portal.call(create_authorized_dataset, name, team.member)
    assert _as(client, team.member).get(f"{INTEGRATIONS}/sources").json()["mayWrite"]
    limited = _limit(client, team, team.owner, team.member, access="read")
    assert limited.status_code == 200, limited.text

    # Its time has come. This is not a crash of the scheduler.
    client.portal.call(_sync, account.id)

    # Refused before the service was asked, so that nothing counts as read.
    assert wiki.calls == []
    member = _as(client, team.member)
    said = member.get(f"{INTEGRATIONS}/sources").json()
    assert said["mayWrite"] is False
    [source] = said["sources"]
    assert not source["items"]
    # No reason says yet that it is because of the person's access: "internal" is what is left.
    assert (source["sync"]["state"], source["sync"]["reason"]) == ("partly", "internal")
    # Pressing for it, and changing the account, is refused at once.
    for method, path in (
        ("POST", f"/{provider}/sync"),
        ("PUT", f"/sources/{account.id}/schedule"),
        ("DELETE", f"/{provider}/connection"),
        ("DELETE", f"/mcp/cards/{uuid4()}/account"),
    ):
        refused = member.request(method, INTEGRATIONS + path, json={})
        assert refused.status_code == 403, path
        assert "read only" in refused.text
