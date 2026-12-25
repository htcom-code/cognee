"""What an owner or admin sets for a member holds on every path, and only narrows.

Real rows in a real database, and the real app: only the credential check is replaced, so
each request passes ``get_authenticated_user``.
"""

import asyncio
import json
import pathlib
import re
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

import cognee
from cognee.modules.data.methods import create_authorized_dataset
from cognee.modules.users.capabilities.methods import authorized_grant_capability
from cognee.modules.users.methods import create_user, get_user
from cognee.modules.users.permissions.methods import (
    authorized_give_permission_on_datasets,
    get_all_user_permission_datasets,
)
from cognee.modules.users.team_access import AccessLimitedError, get_access_level
from cognee.modules.users.team_access.check_request import _READ_ROUTES
from cognee.modules.users.tenants.methods import add_user_to_tenant, create_tenant, select_tenant

_SYSTEM_ROOT = str(
    pathlib.Path(__file__).resolve().parents[3] / ".cognee_system" / "test_team_access"
)
_ROUTES = pathlib.Path(__file__).resolve().parents[3] / "journeys" / "api_routes_snapshot.json"
MCP = {"X-Cognee-Client": "mcp"}


@pytest.fixture(autouse=True, scope="module")
def _isolated_db():
    from cognee.infrastructure.databases.relational import get_relational_engine
    from cognee.infrastructure.databases.relational.create_relational_engine import (
        create_relational_engine,
    )

    cognee.config.system_root_directory(_SYSTEM_ROOT)
    create_relational_engine.cache_clear()

    async def _create():
        await get_relational_engine().delete_database()
        await get_relational_engine().create_database()

    asyncio.run(_create())
    create_relational_engine.cache_clear()


def app_auth_dependency():
    """The credential check of the app's routes.

    Not imported from its module: test_conditional_authentication imports that module anew,
    and the app keeps the functions it was built with.
    """
    from cognee.api.v1.permissions.routers import get_team_settings_router

    authenticate = get_team_settings_router.__globals__["get_authenticated_user"]
    return authenticate.__globals__["_auth_dependency"]


async def _person(parent=None):
    return await create_user(f"{uuid4()}@example.com", "secret", parent_user_id=parent)


async def _make_team():
    """A team with an owner, an admin and a member, each working in it, and their datasets."""
    owner, admin, member = [await _person() for _ in range(3)]
    team_id = await create_tenant(f"team {uuid4()}", owner.id)
    for person in (admin, member):
        await add_user_to_tenant(person.id, team_id, owner.id)
        await select_tenant(person.id, team_id)
    await authorized_grant_capability(admin.id, ["manage_users"], owner.id, team_id)
    owner, admin, member = [await get_user(person.id) for person in (owner, admin, member)]
    shared = await create_authorized_dataset("shared", owner)
    for permission in ("read", "write"):
        await authorized_give_permission_on_datasets(team_id, [shared.id], permission, owner.id)
    own = await create_authorized_dataset("own", member)
    return SimpleNamespace(
        id=team_id, owner=owner, admin=admin, member=member, shared=shared, own=own
    )


@pytest.fixture
def client():
    from cognee.api.client import app

    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client
    app.dependency_overrides.pop(app_auth_dependency(), None)


@pytest.fixture
def team(client):
    return client.portal.call(_make_team)


def _as(client, user):
    client.app.dependency_overrides[app_auth_dependency()] = lambda: user
    return client


def _limit(client, team, by, person, **limits):
    return _as(client, by).patch(
        f"/api/v1/permissions/tenants/{team.id}/users/{person.id}/access", json=limits
    )


def _names(client, user, permission):
    return sorted(
        dataset.name
        for dataset in client.portal.call(get_all_user_permission_datasets, user, permission)
    )


def test_nothing_changes_until_a_limit_is_set(client, team):
    assert _names(client, team.member, "write") == ["own", "shared"]
    status = _as(client, team.member).get("/api/v1/permissions/mcp").json()
    assert (status["access"], status["scope"], status["enabled"]) == ("write", "write", True)


def test_read_only_covers_shared_and_own_datasets_and_is_undone_by_lifting_it(client, team):
    assert _limit(client, team, team.admin, team.member, access="read").status_code == 200

    assert _names(client, team.member, "read") == ["own", "shared"]
    for permission in ("write", "delete", "share"):
        assert _names(client, team.member, permission) == []
    with pytest.raises(AccessLimitedError):
        client.portal.call(create_authorized_dataset, "another", team.member)

    assert _limit(client, team, team.admin, team.member, access="write").status_code == 200
    assert _names(client, team.member, "write") == ["own", "shared"]


def test_read_only_covers_the_agents_of_the_member(client, team):
    agent = client.portal.call(_person, team.member.id)
    agents_agent = client.portal.call(_person, agent.id)
    _limit(client, team, team.owner, team.member, access="read")

    for user in (agent, agents_agent):
        assert client.portal.call(get_access_level, user, team.id) == "read"


def test_read_only_ends_at_the_team(client, team):
    _limit(client, team, team.owner, team.member, access="read")
    client.portal.call(create_tenant, f"own team {uuid4()}", team.member.id)
    elsewhere = client.portal.call(get_user, team.member.id)

    assert client.portal.call(create_authorized_dataset, "mine", elsewhere)


def _write_routes():
    """Every route that is not a GET and not listed as reading, with made-up ids."""
    routes = [tuple(route.split(" ", 1)) for route in json.loads(_ROUTES.read_text())]
    reads = {(method, f"/api/v1{path}") for method, path in _READ_ROUTES}
    for method, path in routes:
        if method == "GET" or (method, path.rstrip("/")) in reads:
            continue
        # Not behind get_authenticated_user: sign-in, the account itself (fastapi-users), Slack.
        # The protocol route /omp/lookup is a search.
        if path.startswith(("/api/v1/auth/", "/api/v1/users/", "/api/v1/slack/", "/omp/")):
            continue
        yield method, path


def test_the_listed_read_routes_exist():
    routes = {
        (method, path.rstrip("/"))
        for method, path in (route.split(" ", 1) for route in json.loads(_ROUTES.read_text()))
    }
    assert {(method, f"/api/v1{path}") for method, path in _READ_ROUTES} <= routes


def test_a_read_only_member_is_refused_on_every_other_route(client, team):
    _limit(client, team, team.owner, team.member, access="read")
    as_member = _as(client, team.member)

    let_through = {}
    for method, route in _write_routes():
        path = re.sub(r"{\w+_id}", lambda _: str(uuid4()), route)
        response = as_member.request(method, re.sub(r"[{}]", "", path), json={})
        if response.status_code != 403 or "read only" not in response.text:
            let_through[f"{method} {route}"] = (response.status_code, response.text)

    assert let_through == {}


def test_mcp_scope_narrows_only_requests_of_the_mcp_server(client, team):
    _limit(client, team, team.owner, team.member, mcp_scope="read")
    as_member = _as(client, team.member)

    refused = as_member.post("/api/v1/datasets", json={"name": "a"}, headers=MCP)
    assert refused.status_code == 403
    assert "through MCP" in refused.text
    assert as_member.get("/api/v1/datasets", headers=MCP).status_code == 200
    assert as_member.post("/api/v1/datasets", json={"name": "a"}).status_code == 200


def test_mcp_scope_never_widens_the_access(client, team):
    _limit(client, team, team.owner, team.member, access="read", mcp_scope="write")
    assert _as(client, team.member).get("/api/v1/permissions/mcp").json()["scope"] == "read"
    response = client.post("/api/v1/datasets", json={"name": "a"}, headers=MCP)
    assert response.status_code == 403


def test_mcp_off_leaves_only_the_way_to_another_team(client, team):
    _limit(client, team, team.owner, team.member, mcp_scope="off")
    as_member = _as(client, team.member)

    assert as_member.get("/api/v1/datasets", headers=MCP).status_code == 403
    assert as_member.post("/api/v1/search", json={}, headers=MCP).status_code == 403
    assert as_member.get("/api/v1/permissions/mcp", headers=MCP).json()["scope"] == "off"
    assert as_member.get("/api/v1/permissions/tenants/me", headers=MCP).status_code == 200
    assert as_member.get("/api/v1/datasets").status_code == 200


def test_the_team_switch_and_default(client, team):
    url = f"/api/v1/permissions/tenants/{team.id}/mcp"

    def scope(person):
        return _as(client, person).get("/api/v1/permissions/mcp").json()["scope"]

    assert (
        _as(client, team.admin).put(url, json={"enabled": True, "defaultScope": "read"}).status_code
        == 200
    )
    assert scope(team.member) == "read"
    _limit(client, team, team.admin, team.member, mcp_scope="write")
    assert scope(team.member) == "write"
    _limit(client, team, team.admin, team.member, mcp_scope=None)
    assert scope(team.member) == "read"

    _limit(client, team, team.admin, team.member, mcp_scope="write")
    _as(client, team.owner).put(url, json={"enabled": False, "defaultScope": "write"})
    assert scope(team.member) == scope(team.owner) == "off"


def test_who_may_limit_whom(client, team):
    outsider = client.portal.call(_person)
    other = client.portal.call(_make_team)

    # A member limits nobody, themselves included, and cannot lift their own limit.
    for person in (team.member, team.admin, team.owner):
        assert _limit(client, team, team.member, person, access="write").status_code == 403
    # Neither does somebody else's owner.
    assert _limit(client, team, other.owner, team.member, access="read").status_code == 403
    # An admin limits plain members only.
    for person in (team.admin, team.owner):
        assert _limit(client, team, team.admin, person, mcp_scope="read").status_code == 403
    # The owner sets anybody's scope, but the owner and admins always read and write.
    for person in (team.admin, team.owner):
        assert _limit(client, team, team.owner, person, mcp_scope="read").status_code == 200
        assert _limit(client, team, team.owner, person, access="read").status_code == 400
    assert _limit(client, team, team.owner, outsider, access="read").status_code == 404
    assert _limit(client, team, team.owner, team.member, access="off").status_code == 400


def test_a_limit_does_not_hold_while_somebody_is_an_admin(client, team):
    _limit(client, team, team.owner, team.member, access="read")
    client.portal.call(
        authorized_grant_capability, team.member.id, ["manage_users"], team.owner.id, team.id
    )
    assert client.portal.call(get_access_level, team.member, team.id) == "write"


def test_only_managers_reach_the_team_settings(client, team):
    base = f"/api/v1/permissions/tenants/{team.id}"
    as_member = _as(client, team.member)
    assert as_member.get(f"{base}/llm").status_code == 403
    assert as_member.put(f"{base}/llm", json={}).status_code == 403
    assert (
        as_member.put(f"{base}/mcp", json={"enabled": True, "defaultScope": "write"}).status_code
        == 403
    )
    assert as_member.get(f"{base}/users").status_code == 403


def test_the_members_list_shows_the_limits(client, team):
    _limit(client, team, team.owner, team.member, access="read", mcp_scope="off")
    members = _as(client, team.owner).get(f"/api/v1/permissions/tenants/{team.id}/users").json()
    by_id = {member["id"]: (member["access"], member["mcp_scope"]) for member in members}
    assert by_id[str(team.member.id)] == ("read", "off")
    assert by_id[str(team.admin.id)] == ("write", None)
