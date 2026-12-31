"""MCP servers registered as data sources, their accounts, and what they bring.

Real routes and tables on one SQLite file. The MCP server is a small one in this file.
"""

import asyncio
import base64
import importlib
from contextlib import asynccontextmanager
from types import SimpleNamespace
from uuid import uuid4

import pytest
import pytest_asyncio
from fastapi import Depends, FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from cognee.api.client import exception_handler as render_cognee_error
from cognee.api.v1.integrations.routers.get_integrations_router import get_integrations_router
from cognee.exceptions import CogneeApiError
from cognee.modules.call_log.models import CallLog
from cognee.modules.data.models import Dataset
from cognee.modules.integrations.credentials import decrypt_token_payload
from cognee.modules.integrations.mcp import accounts, integration, link, reading, sources, sync
from cognee.modules.integrations.mcp.integration import McpIntegration, get_mcp_integration
from cognee.modules.integrations.mcp.known import suggest
from cognee.modules.integrations.mcp.wish import Bring, McpWish
from cognee.modules.integrations.models import (
    IntegrationCredential,
    McpImage,
    McpLogin,
    McpSource,
    McpWrite,
)
from cognee.modules.integrations.registry import supported_integrations
from cognee.modules.integrations.source_apps import load_source_apps
from cognee.modules.notifications.errors import NotMcpError, SendingError
from cognee.modules.notifications.tools import describe_tool
from cognee.modules.users.connections.web_user import get_web_user
from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.models import (
    AccessEvent,
    PrincipalCapability,
    Role,
    ServerSetting,
    SourceRequest,
    Tenant,
    User,
    UserRole,
    UserTenant,
)

ADDRESS = "https://wiki.example/mcp"
PNG = "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\nrest").decode()
_ENGINE_READERS = (
    "cognee.modules.call_log.methods.record_call",
    "cognee.modules.integrations.mcp.accounts",
    "cognee.modules.integrations.mcp.images",
    "cognee.modules.integrations.mcp.integration",
    "cognee.modules.integrations.mcp.sources",
    "cognee.modules.integrations.source_requests",
    "cognee.modules.integrations.source_wishes",
    "cognee.modules.users.approval.history",
    "cognee.modules.users.permissions.methods.get_effective_capabilities",
    "cognee.modules.users.permissions.methods.get_tenant",
    "cognee.modules.users.server_settings",
    "cognee.modules.users.team_access.levels",
)


def _tool(name, params, required=(), reads=True):
    return {
        "name": name,
        "annotations": {} if reads is None else {"readOnlyHint": reads},
        "inputSchema": {
            "properties": {one: {"type": "string"} for one in params},
            "required": list(required),
        },
    }


class Wiki:
    """An MCP server with the tools of Outline that matter here."""

    def __init__(self):
        self.tools = [
            _tool("list_documents", ["offset", "limit", "collectionId"]),
            _tool("list_collections", ["offset", "limit"]),
            _tool("fetch", ["resource", "id"], ["resource", "id"]),
            _tool("create_document", ["title", "text", "collectionId"], ["title"], reads=False),
        ]
        self.documents = {
            f"d{at}": {"title": f"Page {at}", "text": f"Text {at}", "at": "1", "in": "c1"}
            for at in range(3)
        }
        self.keys = {"good"}
        self.calls = []
        self.size = 2
        self.problem = None
        # Documents that the next list leaves out.
        self.hidden = []
        self.icons = None

    @asynccontextmanager
    async def open(self, address, credential, *, public_only=False):
        assert public_only
        if self.problem:
            raise self.problem
        if credential not in self.keys:
            raise SendingError("wrong_credential", "no")
        yield self

    async def list_tools(self):
        return self.tools

    async def call_tool(self, name, arguments):
        self.calls.append((name, arguments))
        if name == "list_collections":
            return [{"id": "c1", "name": "Handbook"}] if arguments.get("offset") == "0" else []
        if name == "list_documents":
            start = int(arguments.get("offset", 0))
            hidden = self.hidden.pop(0) if start == 0 and self.hidden else set()
            shown = [
                {"document": {"id": id_, "title": one["title"], "updatedAt": one["at"]}}
                for id_, one in self.documents.items()
                if id_ not in hidden and arguments.get("collectionId", one["in"]) == one["in"]
            ]
            return shown[start : start + self.size]
        if arguments["resource"] == "user":
            return {"id": "u1", "email": "robot@wiki.example"}
        if arguments["id"] not in self.documents:
            raise SendingError("tool_failed", "gone")
        text, title = (self.documents[arguments["id"]][one] for one in ("text", "title"))
        return [
            {"document": {"id": arguments["id"], "title": title}},
            *([{"text": text}] if text else []),
        ]


@pytest.fixture
def wiki(monkeypatch):
    wiki = Wiki()
    monkeypatch.setattr(link, "open_session", wiki.open)
    return wiki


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
async def world(database, wiki, monkeypatch):
    """Person 0 runs the server, 1 works in the team, 2 is in none. The team belongs to 1."""
    looked_for = []

    async def find_icon(address, named):
        looked_for.append(address)
        return PNG if named else None

    monkeypatch.setattr(sources, "find_icon", find_icon)
    tables = (
        AccessEvent,
        CallLog,
        Dataset,
        McpImage,
        McpLogin,
        McpSource,
        McpWrite,
        PrincipalCapability,
        Role,
        ServerSetting,
        SourceRequest,
        UserRole,
        UserTenant,
    )
    async with database.engine.begin() as connection:
        await connection.run_sync(
            McpSource.metadata.create_all, tables=[one.__table__ for one in tables]
        )
    for name in _ENGINE_READERS:
        module = importlib.import_module(name)
        monkeypatch.setattr(module, "get_relational_engine", lambda: database)
    monkeypatch.setattr(
        importlib.import_module("cognee.modules.users.methods.get_user"),
        "get_relational_engine",
        lambda: database,
    )
    monkeypatch.setenv("LOGIN_UI_URL", "https://cognee.example")
    monkeypatch.setenv("LOGIN_REDIRECT_URI", "https://cognee.example/api/v1/auth/provider-callback")

    async def summary(credential, name):
        return None, 0

    monkeypatch.setattr(accounts, "dataset_summary", summary)
    synced = []
    monkeypatch.setattr(
        accounts, "spawn_background", lambda work, **_: (work.close(), synced.append(1))
    )
    people = [_person(is_superuser=True), _person(), _person()]
    team = Tenant(id=uuid4(), name="Writers", owner_id=people[1].id)
    async with database.get_async_session() as session:
        session.add_all([*people, team])
        await session.flush()
        session.add(UserTenant(user_id=people[1].id, tenant_id=team.id))
        people[1].tenant_id = team.id
        await session.commit()

    app, caller = FastAPI(), {}
    app.include_router(
        get_integrations_router(),
        prefix="/api/v1/integrations",
        dependencies=[Depends(load_source_apps)],
    )
    app.dependency_overrides[get_authenticated_user] = lambda: caller["is"]
    app.dependency_overrides[get_web_user] = lambda: caller["is"]
    app.add_exception_handler(CogneeApiError, render_cognee_error)
    before = dict(supported_integrations)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:

        async def act(person, method, path, body=None, status=None):
            caller["is"] = people[person]
            response = await client.request(method, f"/api/v1/integrations{path}", json=body)
            if status is not None:
                assert response.status_code == status, response.text
            return response

        yield SimpleNamespace(
            act=act,
            people=people,
            team=team,
            database=database,
            synced=synced,
            looked_for=looked_for,
        )
    supported_integrations.clear()
    supported_integrations.update(before)


def _wish(world, **values):
    return {
        "name": "Wiki",
        "image": None,
        "address": ADDRESS,
        "signIn": "key",
        "whose": "team",
        "teamId": str(world.team.id),
        "reach": "write",
        "asks": True,
        "tools": ["create_document"],
        "saidReads": [],
        "bring": None,
        **values,
    }


async def _register(world, **values):
    """A source in use. Returns its id."""
    wish = _wish(world, **values)
    checked = await world.act(
        0, "POST", "/mcp/sources/check", {"id": None, "wish": wish, "key": "good"}, 200
    )
    source_id = checked.json()["id"]
    await world.act(0, "PUT", f"/mcp/sources/{source_id}", wish, 204)
    return source_id


async def _rows(world, table):
    async with world.database.get_async_session() as session:
        return list(await session.scalars(select(table)))


async def _list(world):
    return (await world.act(0, "GET", "/mcp/sources", status=200)).json()["sources"]


@pytest.mark.asyncio
async def test_a_known_service_is_registered_with_its_suggestion(world, wiki):
    checked = await world.act(
        0,
        "POST",
        "/mcp/sources/check",
        {"id": None, "wish": _wish(world, image=PNG), "key": "good"},
        200,
    )
    found = checked.json()["checked"]
    assert (found["known"], found["account"]) == ("Outline", "robot@wiki.example")
    assert found["suggest"]["list"]["idAt"] == "document.id"
    source_id = checked.json()["id"]

    [draft] = await _list(world)
    assert draft["state"] == "draft"
    assert draft["keySet"]
    assert "good" not in str(draft)
    tried = await world.act(0, "POST", f"/mcp/sources/{source_id}/try", found["suggest"], 200)
    assert [one["start"] for one in tried.json()] == ["Text 0", "Text 1", "Text 2"]
    called = await world.act(
        0,
        "POST",
        f"/mcp/sources/{source_id}/call",
        {"tool": "list_documents", "values": {"limit": "2"}},
        200,
    )
    assert called.json()["count"] == 2
    assert {"path": "document.title", "value": "Page 0"} in called.json()["found"]
    # A tool that writes is never tried.
    refused = await world.act(
        0,
        "POST",
        f"/mcp/sources/{source_id}/call",
        {"tool": "create_document", "values": {"title": "x"}},
        409,
    )
    assert refused.json()["code"] == "tool_fails"
    assert all(name != "create_document" for name, _ in wiki.calls)

    wish = {**_wish(world, bring=found["suggest"]), "image": draft["image"]}
    await world.act(0, "PUT", f"/mcp/sources/{source_id}", wish, 204)
    [source] = await _list(world)
    assert (source["state"], source["accounts"], source["pending"]) == ("on", 1, None)
    assert world.synced == [1]
    image = await world.act(2, "GET", source["image"].removeprefix("/api/v1/integrations"))
    assert image.headers["content-type"] == "image/png"
    [credential] = await _rows(world, IntegrationCredential)
    assert (credential.user_id, credential.workspace_id) == (world.people[1].id, world.team.id)
    assert credential.provider_metadata["selected_parts"] == []
    assert [one.action for one in await _rows(world, AccessEvent)] == [
        "mcp_source_added",
        "mcp_source_connected",
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "problem, key, code",
    [
        (None, "bad", "wrong_key"),
        (None, "", "wrong_key"),
        (SendingError("no_answer", "x"), "good", "no_answer"),
        (NotMcpError(), "good", "not_mcp"),
    ],
)
async def test_a_check_that_fails_keeps_nothing(world, wiki, problem, key, code):
    wiki.problem = problem
    body = {"id": None, "wish": _wish(world), "key": key}
    answer = await world.act(0, "POST", "/mcp/sources/check", body, 409)
    assert answer.json()["code"] == code
    assert await _list(world) == []


@pytest.mark.asyncio
async def test_changes_count_once_they_are_saved(world, wiki):
    source_id = await _register(world)
    wiki.keys = {"good", "other"}
    changed = _wish(world, name="Handbook", address="https://new.example/mcp")
    # Another address needs its own key.
    body = {"id": source_id, "wish": changed, "key": ""}
    answer = await world.act(0, "POST", "/mcp/sources/check", body, 409)
    assert answer.json()["code"] == "wrong_key"
    await world.act(0, "PUT", f"/mcp/sources/{source_id}", changed, 422)

    await world.act(0, "POST", "/mcp/sources/check", {**body, "key": "other"}, 200)
    [source] = await _list(world)
    assert (source["name"], source["pending"]["name"]) == ("Wiki", "Handbook")
    await world.act(0, "DELETE", f"/mcp/sources/{source_id}/pending", status=204)
    assert (await _list(world))[0]["pending"] is None

    await world.act(0, "POST", "/mcp/sources/check", {**body, "key": "other"}, 200)
    await world.act(0, "PUT", f"/mcp/sources/{source_id}", changed, 204)
    [credential] = await _rows(world, IntegrationCredential)
    assert decrypt_token_payload(credential) == {"key": "other"}
    assert credential.status == "active"


@pytest.mark.asyncio
async def test_another_team_goes_on_with_the_same_account(world):
    source_id = await _register(world)
    other = Tenant(id=uuid4(), name="Readers", owner_id=world.people[2].id)
    async with world.database.get_async_session() as session:
        session.add(other)
        await session.commit()
    wish = _wish(world, teamId=str(other.id))
    await world.act(0, "PUT", f"/mcp/sources/{source_id}", wish, 204)
    states = {one.workspace_id: one.status for one in await _rows(world, IntegrationCredential)}
    assert states == {world.team.id: "revoked", other.id: "active"}


@pytest.mark.asyncio
async def test_a_dataset_is_named_after_the_source_and_the_team(world):
    owner_id = world.people[1].id
    async with world.database.get_async_session() as session:
        session.add(Dataset(id=uuid4(), name="Wiki_Writers", owner_id=owner_id))
        # Of somebody else, and so in nobody's way.
        session.add(Dataset(id=uuid4(), name="사내_위키_Writers", owner_id=world.people[2].id))
        await session.commit()

    async def names():
        rows = await _rows(world, IntegrationCredential)
        return sorted(one.provider_metadata["dataset_name"] for one in rows)

    await _register(world)
    source_id = await _register(world)
    await _register(world, name="사내 위키")
    expected = ["Wiki_Writers_2", "Wiki_Writers_3", "사내_위키_Writers"]
    assert await names() == expected
    # Connected again, it goes on with the same one.
    path = f"/mcp/cards/{source_id}/account"
    await world.act(0, "POST", path, {"reach": "read", "key": "good"}, 200)
    assert await names() == expected


@pytest.mark.asyncio
async def test_only_administrators_register(world):
    source_id = await _register(world)
    for method, path, body in (
        ("GET", "", None),
        ("POST", "/check", {"id": None, "wish": _wish(world), "key": "good"}),
        ("GET", f"/{source_id}/tools", None),
        ("POST", f"/{source_id}/call", {"tool": "fetch", "values": {}}),
        ("PUT", f"/{source_id}", _wish(world)),
        ("PUT", f"/{source_id}/on", {"on": False}),
        ("DELETE", f"/{source_id}/pending", None),
        ("DELETE", f"/{source_id}", None),
    ):
        await world.act(1, method, f"/mcp/sources{path}", body, 403)


@pytest.mark.asyncio
async def test_who_sees_a_card(world):
    source_id = await _register(world)

    async def names(person):
        answer = await world.act(person, "GET", "/mcp/cards", status=200)
        return [one["name"] for one in answer.json()["cards"]]

    assert [await names(one) for one in range(3)] == [["Wiki"], ["Wiki"], []]
    card = (await world.act(1, "GET", "/mcp/cards")).json()["cards"][0]
    assert (card["mine"]["account"], card["accounts"]) == ("robot@wiki.example", None)
    # While they work in another team it is not there, except for who runs the server.
    world.people[1].tenant_id = None
    assert [await names(one) for one in range(2)] == [["Wiki"], []]
    world.people[1].tenant_id = world.team.id
    # The account of the team is not the member's to change, even if the team is theirs.
    await world.act(1, "DELETE", f"/mcp/cards/{source_id}/account", status=403)
    await world.act(0, "PUT", f"/mcp/sources/{source_id}/on", {"on": False}, 204)
    assert await names(1) == []
    assert (await _list(world))[0]["accounts"] == 1


@pytest.mark.asyncio
async def test_everybody_connects_their_own_within_what_is_allowed(world):
    source_id = await _register(world, whose="each", teamId=None, reach="read")
    # The administrator's key was for the check.
    assert await _rows(world, IntegrationCredential) == []
    path = f"/mcp/cards/{source_id}/account"
    refused = await world.act(2, "POST", path, {"reach": "write", "key": "bad"}, 409)
    assert refused.json()["code"] == "wrong_key"
    await world.act(2, "POST", path, {"reach": "write", "key": "good"}, 200)
    mine = (await world.act(2, "GET", "/mcp/cards")).json()["cards"][0]["mine"]
    assert (mine["reach"], mine["ended"]) == ("read", False)
    await world.act(2, "PUT", path, {"reach": "write"}, 422)
    assert (await world.act(1, "GET", "/mcp/cards")).json()["cards"][0]["mine"] is None

    await world.act(2, "DELETE", path, status=204)
    assert (await world.act(2, "GET", "/mcp/cards")).json()["cards"][0]["mine"] is None


@pytest.mark.asyncio
async def test_the_account_of_a_team_is_looked_after_by_administrators(world, wiki):
    bring = suggest([describe_tool(one) for one in wiki.tools]).to_json()
    source_id = await _register(world, bring=bring)

    async def listed(person):
        return (await world.act(person, "GET", "/sources", status=200)).json()["sources"]

    [account] = await listed(0)
    assert account["provider"] == {"id": source_id, "name": "Wiki"}
    assert await listed(1) == []
    parts = await world.act(0, "GET", f"/{source_id}/resources", status=200)
    assert [one["name"] for one in parts.json()["resources"]] == ["Handbook"]
    assert parts.json()["selected"] == []
    # To everybody else it is as if there were none.
    hidden = await world.act(1, "GET", f"/{source_id}/resources")
    assert "Handbook" not in hidden.text
    services = (await world.act(0, "GET", "/sources")).json()["services"]
    assert source_id not in [one["id"] for one in services]
    status = (await world.act(1, "GET", "/status")).json()["integrations"]
    assert source_id not in [one["provider"] for one in status]


@pytest.mark.asyncio
async def test_removing_ends_the_accounts(world):
    source_id = await _register(world, image=PNG)
    await world.act(0, "DELETE", f"/mcp/sources/{source_id}", status=204)
    [credential] = await _rows(world, IntegrationCredential)
    assert credential.status == "revoked"
    assert await _rows(world, McpImage) == []
    assert get_mcp_integration(source_id) is None


@pytest.mark.asyncio
async def test_a_picture_has_to_be_one(world):
    svg = "data:image/png;base64," + base64.b64encode(b"<svg onload='x'/>").decode()
    body = {"id": None, "wish": _wish(world, image=svg), "key": "good"}
    await world.act(0, "POST", "/mcp/sources/check", body, 422)
    assert await _list(world) == []


@pytest.mark.asyncio
async def test_an_account_the_service_refuses_has_ended(world, wiki):
    source_id = await _register(world)
    [credential] = await _rows(world, IntegrationCredential)
    wiki.keys = set()
    with pytest.raises(Exception, match="does not take this sign-in"):
        async with get_mcp_integration(source_id).open_account(credential):
            pass
    assert (await _list(world))[0]["trouble"] == "ended"
    assert (await world.act(1, "GET", "/mcp/cards")).json()["cards"][0]["mine"]["ended"]


@pytest.fixture
def pages(monkeypatch, wiki):
    """The sign-in of a service, which is tried for itself in ``test_mcp_login.py``."""
    pytest.importorskip("mcp.client.oauth", reason="mcp needs Python 3.11")
    from cognee.modules.integrations.mcp import login

    pages = SimpleNamespace(started=[], ended=[], refused=None)

    async def start_login(one, session_id, data):
        pages.started.append((one, session_id, data))
        return "https://wiki.example/authorize"

    async def finish_login(path, query, user, session_id):
        one, started_in, data = pages.started[-1]
        assert (user, session_id) == (one.user, started_in)
        if pages.refused is not None:
            raise login.LoginRefusedError(data, pages.refused)
        return one, data, False

    async def end_login(one):
        pages.ended.append(one.name)

    async def get_token(one, rejected=None):
        return "good"

    for one in (start_login, finish_login, end_login, get_token):
        monkeypatch.setattr(login, one.__name__, one)
    return pages


@pytest.mark.asyncio
async def test_signing_in_at_the_service_makes_the_account_of_the_team(world, pages):
    wish = _wish(world, signIn="browser")
    body = {"id": None, "wish": wish, "key": ""}
    answer = (await world.act(0, "POST", "/mcp/sources/check", body, 200)).json()
    assert (answer["leave"], answer["checked"]) == ("https://wiki.example/authorize", None)
    source_id = answer["id"]
    page = f"https://cognee.example/settings/sources/{source_id}"

    pages.refused = True
    back = await world.act(0, "GET", "/mcp/callback/x?error=access_denied")
    assert back.headers["location"] == f"{page}?refused=1"
    await world.act(0, "PUT", f"/mcp/sources/{source_id}", wish, 422)

    pages.refused = None
    back = await world.act(0, "GET", "/mcp/callback/x?code=c")
    assert back.headers["location"] == page
    tools = await world.act(0, "GET", f"/mcp/sources/{source_id}/tools", status=200)
    assert tools.json()["account"] == "robot@wiki.example"
    await world.act(0, "PUT", f"/mcp/sources/{source_id}", wish, 204)
    [credential] = await _rows(world, IntegrationCredential)
    assert decrypt_token_payload(credential)["login"]["name"] == pages.started[0][0].name
    assert pages.ended == []

    # Another account of the team: the first one ends once the new one is there.
    path = f"/mcp/cards/{source_id}/account"
    await world.act(0, "POST", path, {"reach": "read"}, 200)
    back = await world.act(0, "GET", "/mcp/callback/x?code=c")
    assert back.headers["location"] == "https://cognee.example/sources"
    assert pages.ended == [pages.started[0][0].name]


@pytest.mark.asyncio
async def test_nobody_finishes_a_sign_in_in_another_browser(world, pages):
    back = await world.act(0, "GET", "/mcp/callback/x?code=c")
    assert back.headers["location"] == "https://cognee.example/sources"
    assert pages.started == []


# --- Its picture ------------------------------------------------------------------------------


async def _check(world, source_id=None, *, removed=False, **values):
    body = {"id": source_id, "wish": _wish(world, **values), "key": "good", "imageRemoved": removed}
    return (await world.act(0, "POST", "/mcp/sources/check", body, 200)).json()


@pytest.mark.asyncio
async def test_a_picture_is_found_with_the_check(world, wiki):
    wiki.icons = [{"src": "x"}]
    first = await _check(world)
    assert first["image"].startswith("/api/v1/integrations/mcp/images/")
    assert "icons" not in first["checked"]
    [draft] = await _list(world)
    assert draft["image"] == first["image"]
    # What is there stays, and nothing is looked for.
    again = await _check(world, first["id"], image=first["image"])
    assert again["image"] == first["image"]
    assert len(world.looked_for) == 1
    # Another service has another one.
    other = "https://other.example/mcp"
    moved = await _check(world, first["id"], image=first["image"], address=other)
    assert moved["image"] not in (None, first["image"])
    assert world.looked_for == [ADDRESS, other]
    await world.act(
        0,
        "PUT",
        f"/mcp/sources/{first['id']}",
        _wish(world, image=moved["image"], address=other),
        204,
    )
    [kept] = await _rows(world, McpImage)
    assert moved["image"].endswith(str(kept.id))


@pytest.mark.asyncio
async def test_a_picture_that_was_removed_does_not_come_back(world, wiki):
    wiki.icons = [{"src": "x"}]
    first = await _check(world)
    assert (await _check(world, first["id"], removed=True))["image"] is None
    # Also when the page was loaded anew, as after a sign-in, and does not know of it any more.
    assert (await _check(world, first["id"], address="https://other.example/mcp"))["image"] is None
    assert len(world.looked_for) == 1


@pytest.mark.asyncio
async def test_an_uploaded_picture_stays_for_another_address(world, wiki):
    wiki.icons = [{"src": "x"}]
    first = await _check(world, image=PNG)
    moved = await _check(
        world, first["id"], image=first["image"], address="https://other.example/mcp"
    )
    assert moved["image"] == first["image"]
    assert world.looked_for == []


@pytest.mark.asyncio
async def test_a_check_works_without_a_picture(world):
    assert (await _check(world))["image"] is None
    assert world.looked_for == [ADDRESS]


@pytest.mark.asyncio
@pytest.mark.parametrize("removed", [False, True])
async def test_a_picture_is_found_when_the_browser_is_back(world, wiki, pages, removed):
    wiki.icons = [{"src": "x"}]
    answer = await _check(world, removed=removed, signIn="browser")
    assert (answer["image"], world.looked_for) == (None, [])
    await world.act(0, "GET", "/mcp/callback/x?code=c")
    [draft] = await _list(world)
    assert (draft["image"] is None) == removed
    assert len(world.looked_for) == (0 if removed else 1)


# --- What is brought ----------------------------------------------------------------------------


@pytest.fixture
def bringing(wiki, monkeypatch):
    """``await bringing()``: one sync after the other. Returns its rows and numbers."""
    bring = suggest([describe_tool(one) for one in wiki.tools])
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
        bring=bring,
    )
    source = McpSource(id=uuid4(), state="on", wish=wish.to_json())
    state = {}

    async def note(*_):
        pass

    monkeypatch.setattr(integration, "_note_trouble", note)
    monkeypatch.setattr(integration, "decrypt_token_payload", lambda _: {"key": "good"})

    async def run(change=lambda bring: bring, part=None):
        one = McpIntegration(source)
        one.wish = wish.model_copy(update={"bring": Bring.model_validate(change(bring.to_json()))})
        stats = dict.fromkeys(
            ("scanned", "skipped", "synced", "deleted", "failed", "failed_read"), 0
        )
        found = [row async for row in sync._iterate_rows(one, None, part, state, stats)]
        return {row["id"]: row.get("content") for row in found}, stats

    run.source = McpIntegration(source)
    return run


@pytest.mark.asyncio
async def test_only_what_changed_is_read_again(bringing, wiki):
    rows, _ = await bringing()
    assert rows == {"d0": "Text 0", "d1": "Text 1", "d2": "Text 2"}
    wiki.documents["d1"] |= {"text": "New", "at": "2"}
    rows, stats = await bringing()
    assert rows == {"d1": "New"}
    assert (stats["skipped"], stats["synced"]) == (2, 1)
    assert stats["skipped_unchanged"] == 2


@pytest.mark.asyncio
async def test_a_document_is_forgotten_when_two_lists_lack_it(bringing, wiki):
    await bringing()
    wiki.hidden = [{"d0"}, set()]
    assert (await bringing())[0] == {}
    del wiki.documents["d0"]
    rows, stats = await bringing()
    assert rows == {"d0": None}
    assert stats["deleted"] == 1
    assert (await bringing())[0] == {}


@pytest.mark.asyncio
async def test_nothing_is_forgotten_when_the_list_may_not_be_whole(bringing, wiki):
    def no_more(bring):
        bring["list"]["more"] = {"how": "none"}
        return bring

    wiki.size = 10
    await bringing(no_more)
    del wiki.documents["d0"]
    assert (await bringing(no_more))[0] == {}


@pytest.mark.asyncio
async def test_a_wrong_place_is_an_error_and_forgets_nothing(bringing):
    await bringing()

    def wrong(bring):
        bring["list"]["idAt"] = "document.number"
        return bring

    with pytest.raises(Exception, match="There is no document.number"):
        await bringing(wrong)


@pytest.mark.asyncio
async def test_a_text_that_cannot_be_read_keeps_what_is_stored(bringing, wiki, monkeypatch):
    await bringing()
    wiki.documents["d1"] |= {"text": "", "at": "2"}
    rows, stats = await bringing()
    assert rows == {}
    assert stats["failed_read"] == 1
    wiki.documents["d1"] |= {"text": "Back"}
    assert (await bringing())[0] == {"d1": "Back"}


@pytest.mark.asyncio
async def test_what_was_just_connected_was_not_synced(bringing, monkeypatch):
    ingestion = importlib.import_module("cognee.modules.integrations.ingestion")
    ran = []

    async def run(_, credential, __):
        ran.append(credential)

    monkeypatch.setattr(ingestion, "run_sync", run)
    new = SimpleNamespace(provider_metadata={"selected_parts": []}, last_synced_at=None)
    await sync.sync_mcp_source(bringing.source, new)
    assert ran == []
    # Somebody took back what was chosen: what is stored has to go.
    emptied = SimpleNamespace(provider_metadata={"selected_parts": []}, last_synced_at=object())
    everything = SimpleNamespace(provider_metadata={}, last_synced_at=None)
    for credential in (emptied, everything):
        await sync.sync_mcp_source(bringing.source, credential)
    assert ran == [emptied, everything]


@pytest.mark.asyncio
async def test_a_part_brings_only_its_own(bringing, wiki):
    wiki.documents["d2"]["in"] = "c2"
    assert (await bringing(part="c2"))[0] == {"d2": "Text 2"}


@pytest.mark.asyncio
async def test_a_list_goes_on_by_its_mark():
    pages = {None: (["a", "b"], "m1"), "m1": (["c"], None)}

    class Link:
        async def call(self, _tool, arguments):
            ids, mark = pages[arguments.get("cursor")]
            return {"items": [{"id": one} for one in ids], "next": mark}

    bring = Bring.model_validate(
        {
            "list": {
                "tool": "list",
                "fixed": {},
                "idAt": "items.id",
                "titleAt": "items.id",
                "changedAt": None,
                "more": {"how": "mark", "markParam": "cursor", "markAt": "next"},
            },
            "read": {"tool": "get", "fixed": {}, "idParam": "id", "textAt": "text"},
            "pick": None,
        }
    )
    found = [one.id async for one in reading.iterate_documents(Link(), bring)]
    assert found == ["a", "b", "c"]


@pytest.mark.asyncio
async def test_rows_reach_the_thread_of_the_sync_and_errors_too():
    async def rows():
        yield 1
        yield 2
        raise ValueError("broken")

    taken = []

    def take():
        taken.extend(sync._from_loop(rows(), loop))

    loop = asyncio.get_running_loop()
    with pytest.raises(ValueError, match="broken"):
        await asyncio.to_thread(take)
    assert taken == [1, 2]


def test_other_services_get_a_guess_with_open_places():
    tools = [
        describe_tool(_tool("search_notes", ["cursor"], reads=None)),
        describe_tool(_tool("get_note", ["noteId"], ["noteId"], reads=None)),
    ]
    guess = suggest(tools)
    assert (guess.list.tool, guess.read.tool, guess.read.id_param) == (
        "search_notes",
        "get_note",
        "noteId",
    )
    assert not guess.is_complete()
    assert suggest([describe_tool(_tool("add", ["text"], reads=False))]) is None


@pytest.mark.parametrize(
    "name, says, deletes",
    [
        ("delete_document", {"readOnlyHint": False, "destructiveHint": True}, True),
        ("update_document", {"readOnlyHint": False, "destructiveHint": True}, False),
        ("deletePage", {}, True),
        ("DELETE_PAGE", None, True),
        ("notion-trash-page", None, True),
        ("create_document", None, False),
        ("list_deleted_documents", None, False),
        ("remove_filter", {"destructiveHint": False}, False),
        ("find_and_delete", {"readOnlyHint": True}, False),
    ],
)
def test_a_tool_that_deletes_is_told_from_one_that_edits(name, says, deletes):
    assert describe_tool({"name": name, "annotations": says})["deletes"] is deletes


@pytest.mark.asyncio
async def test_the_screen_learns_which_tools_delete(world, wiki):
    wiki.tools.append(_tool("delete_document", ["id"], ["id"], reads=False))
    source_id = await _register(world)

    async def deleting():
        found = await world.act(0, "GET", f"/mcp/sources/{source_id}/tools", status=200)
        return [one["name"] for one in found.json()["tools"] if one["deletes"]]

    assert await deleting() == ["delete_document"]
    # One that was looked at before cognee kept it.
    async with world.database.get_async_session() as session:
        row = await session.scalar(select(McpSource))
        row.checked = {
            **row.checked,
            "tools": [
                {name: value for name, value in one.items() if name != "deletes"}
                for one in row.checked["tools"]
            ],
        }
        await session.commit()
    assert await deleting() == ["delete_document"]
