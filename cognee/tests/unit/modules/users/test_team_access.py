"""What an owner or admin sets for a member holds on every path, and only narrows.

Real rows in a real database, and the real app: only the credential check is replaced, so
each request passes ``get_authenticated_user``.
"""

import asyncio
import json
import pathlib
import re
from functools import partial
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

import cognee
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.data.methods import create_authorized_dataset
from cognee.modules.users.capabilities.methods import authorized_grant_capability
from cognee.modules.users.methods import create_user, get_user
from cognee.modules.users.models import UserTenant
from cognee.modules.users.permissions.methods import (
    authorized_give_permission_on_datasets,
    get_all_user_permission_datasets,
    get_effective_capabilities,
    get_principal,
    give_permission_on_dataset,
)
from cognee.modules.users.roles.methods import add_user_to_role, create_role
from cognee.modules.users.system_accounts.methods import create_system_account
from cognee.modules.users.team_access import AccessLimitedError, get_own_level
from cognee.modules.users.team_access.check_request import _READ_ROUTES, _SIGNED_IN_ROUTES
from cognee.modules.users.tenants.methods import (
    add_user_to_tenant,
    create_tenant,
    remove_user_from_tenant,
    select_tenant,
)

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
        assert client.portal.call(get_own_level, user, team.id) == "read"


def test_read_only_ends_at_the_team(client, team):
    _limit(client, team, team.owner, team.member, access="read")
    client.portal.call(create_tenant, f"own team {uuid4()}", team.member.id)
    elsewhere = client.portal.call(get_user, team.member.id)

    assert client.portal.call(create_authorized_dataset, "mine", elsewhere)


def _write_routes():
    """Every route that is not a GET and not listed as reading, with made-up ids."""
    routes = [tuple(route.split(" ", 1)) for route in json.loads(_ROUTES.read_text())]
    reads = {(method, f"/api/v1{path}") for method, path in _READ_ROUTES | _SIGNED_IN_ROUTES}
    for method, path in routes:
        if method == "GET" or (method, path.rstrip("/")) in reads:
            continue
        # Not behind get_authenticated_user: sign-in, the account itself (fastapi-users), Slack.
        # The protocol route /omp/lookup is a search. /account is the person's own.
        if path.startswith(
            (
                "/api/v1/auth/",
                "/api/v1/users/",
                "/api/v1/slack/",
                "/omp/",
                "/api/v1/account/",
            )
        ):
            continue
        yield method, path


def test_the_listed_read_routes_exist():
    routes = {
        (method, path.rstrip("/"))
        for method, path in (route.split(" ", 1) for route in json.loads(_ROUTES.read_text()))
    }
    assert {
        (method, f"/api/v1{path}") for method, path in _READ_ROUTES | _SIGNED_IN_ROUTES
    } <= routes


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


def test_a_read_only_member_changes_their_own_password(client, team):
    _limit(client, team, team.owner, team.member, access="read")
    change = {"current_password": "secret", "password": "a longer one than before"}
    response = _as(client, team.member).put("/api/v1/auth/password", json=change)
    assert response.status_code == 200, response.text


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
    # An admin limits plain members only, and makes no other admin.
    for person in (team.admin, team.owner):
        assert _limit(client, team, team.admin, person, mcp_scope="read").status_code == 403
    assert _limit(client, team, team.admin, team.member, access="admin").status_code == 403
    # The owner sets anybody's scope, but always manages.
    for person in (team.admin, team.owner):
        assert _limit(client, team, team.owner, person, mcp_scope="read").status_code == 200
    for access in ("read", "write", "admin"):
        assert _limit(client, team, team.owner, team.owner, access=access).status_code == 400
    assert _limit(client, team, team.owner, outsider, access="read").status_code == 404
    assert _limit(client, team, team.owner, team.member, access="off").status_code == 400


def test_a_limit_does_not_hold_while_somebody_is_an_admin(client, team):
    _limit(client, team, team.owner, team.member, access="read")
    client.portal.call(
        authorized_grant_capability, team.member.id, ["manage_users"], team.owner.id, team.id
    )
    assert client.portal.call(get_own_level, team.member, team.id) == "admin"


def _capabilities(client, team, person):
    return client.portal.call(get_effective_capabilities, person.id, team.id)


def test_the_owner_makes_an_admin_and_takes_it_back(client, team):
    _limit(client, team, team.owner, team.member, access="read")
    assert _limit(client, team, team.owner, team.member, access="admin").status_code == 200
    assert _capabilities(client, team, team.member) == {"manage_users"}
    assert client.portal.call(get_own_level, team.member, team.id) == "admin"

    # Whatever else they were given to manage with goes too.
    client.portal.call(
        authorized_grant_capability,
        team.member.id,
        ["grant_capabilities", "revoke_capabilities"],
        team.owner.id,
        team.id,
    )
    assert _limit(client, team, team.owner, team.member, access="read").status_code == 200
    assert _capabilities(client, team, team.member) == set()
    assert client.portal.call(get_own_level, team.member, team.id) == "read"


def test_a_failed_lowering_changes_nothing(client, team, monkeypatch):
    """The level, the scope and the capabilities change together or not at all."""
    from sqlalchemy.ext.asyncio import AsyncSession

    _limit(client, team, team.owner, team.admin, mcp_scope="admin")
    execute = AsyncSession.execute

    async def _fail_on_delete(self, statement, *args, **kwargs):
        if getattr(statement, "is_delete", False):
            raise RuntimeError("the database went away")
        return await execute(self, statement, *args, **kwargs)

    with monkeypatch.context() as patched:
        patched.setattr(AsyncSession, "execute", _fail_on_delete)
        assert _limit(client, team, team.owner, team.admin, access="read").status_code == 500

    after = _member(client, team, team.admin)
    assert (after["access"], after["mcp_scope"]) == ("admin", "admin")


def test_an_admin_through_a_role_is_shown_as_one_and_keeps_it_while_in_the_role(client, team):
    role_id = client.portal.call(create_role, f"leads {uuid4()}", team.owner.id)
    client.portal.call(authorized_grant_capability, role_id, ["manage_users"], team.owner.id)
    client.portal.call(add_user_to_role, team.member.id, role_id, team.owner.id)

    assert _member(client, team, team.member)["access"] == "admin"
    refused = _limit(client, team, team.owner, team.member, access="write")
    assert refused.status_code == 400
    assert "through a role" in refused.text


def _member(client, team, person):
    members = _as(client, team.owner).get(f"/api/v1/permissions/tenants/{team.id}/users").json()
    return next(member for member in members if member["id"] == str(person.id))


def test_the_admin_scope_is_for_managers_and_set_by_the_owner(client, team):
    members = f"/api/v1/permissions/tenants/{team.id}/users"
    # Nobody has it until the owner gives it, the owner included.
    for person in (team.admin, team.owner):
        assert _as(client, person).get("/api/v1/permissions/mcp").json()["scope"] == "write"
        refused = client.get(members, headers=MCP)
        assert refused.status_code == 403
        assert "admin scope" in refused.text
        assert client.get(members).status_code == 200

    assert _limit(client, team, team.owner, team.member, mcp_scope="admin").status_code == 400
    assert _limit(client, team, team.admin, team.admin, mcp_scope="admin").status_code == 403
    for person in (team.admin, team.owner):
        assert _limit(client, team, team.owner, person, mcp_scope="admin").status_code == 200
        assert _as(client, person).get("/api/v1/permissions/mcp").json()["scope"] == "admin"
        assert client.get(members, headers=MCP).status_code == 200
    # The default of the team is never "admin".
    refused = client.put(
        f"/api/v1/permissions/tenants/{team.id}/mcp",
        json={"enabled": True, "defaultScope": "admin"},
    )
    assert refused.status_code == 400


def test_the_admin_scope_holds_in_its_team_only(client, team):
    _limit(client, team, team.owner, team.owner, mcp_scope="admin")
    other_id = client.portal.call(create_tenant, f"second {uuid4()}", team.owner.id, False)
    as_owner = _as(client, team.owner)
    assert as_owner.get(f"/api/v1/permissions/tenants/{team.id}/users", headers=MCP).is_success
    refused = as_owner.get(f"/api/v1/permissions/tenants/{other_id}/users", headers=MCP)
    assert refused.status_code == 403


def test_the_admin_scope_ends_with_being_an_admin(client, team):
    _limit(client, team, team.owner, team.admin, mcp_scope="admin")
    _limit(client, team, team.owner, team.admin, access="write")
    assert _member(client, team, team.admin)["mcp_scope"] == "write"
    # Being made an admin again does not bring it back.
    _limit(client, team, team.owner, team.admin, access="admin")
    assert _member(client, team, team.admin)["mcp_scope"] == "write"


def test_the_previous_release_reads_the_admin_scope_as_write(client, team):
    _limit(client, team, team.owner, team.admin, mcp_scope="admin")

    async def _stored():
        async with get_relational_engine().get_async_session() as session:
            return await session.scalar(
                select(UserTenant.mcp_scope).where(
                    UserTenant.user_id == team.admin.id, UserTenant.tenant_id == team.id
                )
            )

    assert client.portal.call(_stored) == "write"


@pytest.mark.parametrize("creator", ["owner", "admin"])
def test_an_agent_never_manages(client, team, creator):
    """Not through its creator, nor with a capability of its own."""
    agent = client.portal.call(_person, getattr(team, creator).id)
    client.portal.call(add_user_to_tenant, agent.id, team.id, team.owner.id)
    client.portal.call(select_tenant, agent.id, team.id)
    client.portal.call(
        authorized_grant_capability, agent.id, ["manage_users"], team.owner.id, team.id
    )
    agent = client.portal.call(get_user, agent.id)

    assert client.portal.call(get_own_level, agent, team.id) == "write"
    as_agent = _as(client, agent)
    assert as_agent.get(f"/api/v1/permissions/tenants/{team.id}/users").status_code == 403
    assert _create_team(as_agent).status_code == 403


def test_the_datasets_of_a_removed_member_get_a_successor(client, team):
    agent = client.portal.call(_person, team.member.id)
    client.portal.call(add_user_to_tenant, agent.id, team.id, team.owner.id)
    client.portal.call(select_tenant, agent.id, team.id)
    agent = client.portal.call(get_user, agent.id)
    client.portal.call(create_authorized_dataset, "of the agent", agent)
    administrator = client.portal.call(
        partial(create_user, f"{uuid4()}@example.com", "secret", is_superuser=True)
    )
    system_id = client.portal.call(
        create_system_account, "a program", team.id, "write", administrator
    )
    path = f"/api/v1/permissions/tenants/{team.id}/users/{team.member.id}"

    assert _as(client, team.member).get(f"{path}/datasets").status_code == 403
    as_admin = _as(client, team.admin)
    listed = as_admin.get(f"{path}/datasets").json()
    assert [one["name"] for one in listed] == ["of the agent", "own"]

    # Nobody, the member themselves, a stranger, an account no person sits behind.
    for successor in (None, team.member.id):
        refused = as_admin.delete(path, params={"successor_id": successor} if successor else {})
        assert (refused.status_code, refused.json()["code"]) == (409, "successor_needed")
    for successor in (client.portal.call(_person).id, system_id):
        assert as_admin.delete(path, params={"successor_id": successor}).status_code == 404
    assert _names(client, team.member, "share") == ["of the agent", "own"]

    removed = as_admin.delete(path, params={"successor_id": team.admin.id})
    assert removed.status_code == 200, removed.text
    for permission in ("read", "write", "delete", "share"):
        assert {"of the agent", "own"} <= set(_names(client, team.admin, permission))
    assert as_admin.get(f"{path}/datasets").status_code == 200


def _create_team(client, **kwargs):
    params = {"tenant_name": f"new {uuid4()}"}
    return client.post("/api/v1/permissions/tenants", params=params, **kwargs)


def test_who_may_create_a_team(client, team):
    for person in (team.owner, team.admin):
        assert _create_team(_as(client, person)).status_code == 200
    in_no_team = client.portal.call(_person)
    for person in (team.member, in_no_team):
        assert _create_team(_as(client, person)).status_code == 403

    client.portal.call(
        remove_user_from_tenant, team.member.id, team.id, team.owner.id, team.owner.id
    )
    removed = client.portal.call(get_user, team.member.id)
    assert _create_team(_as(client, removed)).status_code == 403


def test_the_superuser_creates_the_first_team_but_not_through_mcp(client):
    superuser = client.portal.call(
        partial(create_user, f"{uuid4()}@example.com", "secret", is_superuser=True)
    )
    as_superuser = _as(client, superuser)
    assert _create_team(as_superuser, headers=MCP).status_code == 403
    assert _create_team(as_superuser).status_code == 200


def _team_share(client, method, principal_id, dataset, permission="read"):
    return client.request(
        method,
        f"/api/v1/permissions/datasets/{principal_id}",
        params={"permission_name": permission},
        json=[str(dataset.id)],
    )


def test_a_member_shares_with_a_person_but_not_with_the_team_or_a_role(client, team):
    role_id = client.portal.call(create_role, f"group {uuid4()}", team.owner.id)
    as_member = _as(client, team.member)
    assert _team_share(as_member, "POST", team.admin.id, team.own).status_code == 200
    for principal_id in (team.id, role_id):
        assert _team_share(as_member, "POST", principal_id, team.own).status_code == 403
    assert "own" not in _names(client, team.owner, "read")


def _share_with_everyone(client, team, dataset):
    """A share from before sharing with a whole team took managing it."""

    async def _share():
        await give_permission_on_dataset(await get_principal(team.id), dataset.id, "read")

    client.portal.call(_share)


def test_an_earlier_team_share_stays_and_its_owner_or_a_manager_ends_it(client, team):
    for person in (team.member, team.admin, team.owner):
        _share_with_everyone(client, team, team.own)
        assert "own" in _names(client, team.owner, "read")
        listed = _as(client, person).get(f"/api/v1/permissions/principals/{team.id}/datasets")
        assert str(team.own.id) in [dataset["id"] for dataset in listed.json()]
        assert _team_share(client, "DELETE", team.id, team.own).status_code == 200
        assert "own" not in _names(client, team.owner, "read")


def test_who_may_not_end_a_team_share(client, team):
    other = client.portal.call(_make_team)
    # Not a member whose dataset it is not, nor the owner of another team.
    for person in (team.member, other.owner):
        assert _team_share(_as(client, person), "DELETE", team.id, team.shared).status_code == 403
    # Nor does managing the team reach what somebody shared with one person.
    client.portal.call(
        authorized_give_permission_on_datasets,
        team.admin.id,
        [team.own.id],
        "read",
        team.member.id,
    )
    refused = _team_share(_as(client, team.owner), "DELETE", team.admin.id, team.own)
    assert refused.status_code == 403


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
    assert by_id[str(team.admin.id)] == ("admin", None)
    assert by_id[str(team.owner.id)] == ("admin", None)


SHARES = "/api/v1/permissions/principals/{}/datasets"


@pytest.fixture
def second(client, team):
    """A team that the member of ``team`` administers, while they work in ``team``."""
    second = client.portal.call(_make_team)
    client.portal.call(add_user_to_tenant, team.member.id, second.id, second.owner.id)
    assert _limit(client, second, second.owner, team.member, access="admin").status_code == 200
    return second


def _works_in(client, person):
    return client.portal.call(get_user, person.id).tenant_id


def test_the_mcp_scope_is_told_for_the_team_that_is_named(client, team, second):
    url = "/api/v1/permissions/mcp"
    _limit(client, team, team.owner, team.member, access="read", mcp_scope="off")
    as_member = _as(client, team.member)

    here = as_member.get(url).json()
    assert (here["access"], here["scope"]) == ("read", "off")
    assert as_member.get(url, params={"tenant_id": str(team.id)}).json() == here
    there = as_member.get(url, params={"tenant_id": str(second.id)}).json()
    assert (there["access"], there["scope"]) == ("admin", "write")

    # A team one is not in and one that does not exist answer the same.
    for tenant_id in (second.id, uuid4()):
        refused = _as(client, team.owner).get(url, params={"tenant_id": str(tenant_id)})
        assert refused.status_code == 403
        assert "not a member" in refused.text


def test_what_a_team_shares_is_listed_for_the_team_that_is_named(client, team, second):
    url, named = SHARES.format(second.id), {"tenant_id": str(second.id)}
    as_member = _as(client, team.member)
    assert as_member.get(url).status_code == 403
    assert [d["id"] for d in as_member.get(url, params=named).json()] == [str(second.shared.id)]
    # The rules hold in the team that is named: no other team's shares.
    assert as_member.get(SHARES.format(team.id), params=named).status_code == 403
    assert _as(client, team.owner).get(url, params=named).status_code == 403

    _limit(client, second, second.owner, team.member, mcp_scope="off")
    assert _as(client, team.member).get(url, params=named, headers=MCP).status_code == 403
    assert _as(client, team.member).get(url, params=named).status_code == 200


def test_read_only_where_one_works_does_not_stop_managing_elsewhere(client, team, second):
    _limit(client, team, team.owner, team.member, access="read")
    assert _limit(client, second, team.member, second.member, access="read").status_code == 200
    share = f"/api/v1/permissions/datasets/{second.id}?permission_name=read"
    body = [str(second.shared.id)]
    assert _as(client, team.member).request("DELETE", share, json=body).status_code == 200
    assert _as(client, second.owner).get(SHARES.format(second.id)).json() == []

    # Where they work they still only read, and so do they with the data of both.
    here = f"/api/v1/permissions/datasets/{team.id}?permission_name=read"
    refused = _as(client, team.member).request("DELETE", here, json=[str(team.shared.id)])
    assert refused.status_code == 403
    assert client.post("/api/v1/datasets", json={"name": "a"}).status_code == 403


def test_managing_elsewhere_opens_no_content_of_either_team(client, team, second):
    """Every other route that writes is refused as before, whichever team its ids belong to."""
    _limit(client, team, team.owner, team.member, access="read")
    opened = set()
    for of in (team, second):
        ids = {"tenant_id": of.id, "principal_id": of.id, "dataset_id": of.shared.id}
        for method, route in _write_routes():
            path = re.sub(
                r"{(\w+_id)}", lambda name, ids=ids: str(ids.get(name[1], uuid4())), route
            )
            response = _as(client, team.member).request(method, re.sub(r"[{}]", "", path), json={})
            if response.status_code != 403 or "read only" not in response.text:
                opened.add((of.id, f"{method} {route}"))

    managing = "/api/v1/permissions"
    named = {
        route
        for method, path in _write_routes()
        if (route := f"{method} {path}").split(" ")[1].startswith(f"{managing}/tenants/{{")
    } | {f"DELETE {managing}/datasets/{{principal_id}}"}
    # Creating a team names none, so it is open whichever team the ids are of.
    create = f"POST {managing}/tenants"
    assert opened == {(second.id, route) for route in named} | {
        (team.id, create),
        (second.id, create),
    }


def test_managing_elsewhere_ends_shares_with_that_team_only(client, team, second):
    """Its admin takes back what is shared with it, and gives nobody anything."""
    _limit(client, team, team.owner, team.member, access="read")
    for of, dataset in ((second, team.shared), (second, second.shared), (team, second.shared)):
        url = f"/api/v1/permissions/datasets/{of.id}?permission_name=read"
        given = _as(client, team.member).post(url, json=[str(dataset.id)])
        assert given.status_code == 403
    assert _names(client, team.member, "write") == []


@pytest.mark.parametrize("way", ["mcp", "key"])
def test_read_only_where_one_works_stops_ai_tools_and_keys_everywhere(client, team, second, way):
    _limit(client, second, second.owner, team.member, mcp_scope="admin")
    _limit(client, team, team.owner, team.member, access="read")
    headers = MCP if way == "mcp" else {"X-Api-Key": "whichever"}
    refused = _as(client, team.member).patch(
        f"/api/v1/permissions/tenants/{second.id}/users/{second.member.id}/access",
        json={"access": "read"},
        headers=headers,
    )
    assert refused.status_code == 403
    assert "only read" in refused.text or "read only" in refused.text


def test_a_team_can_be_created_without_working_in_it(client, team, second):
    _limit(client, team, team.owner, team.member, access="read")

    def create(**params):
        name = f"new {uuid4()}"
        answer = _as(client, team.member).post(
            "/api/v1/permissions/tenants", params={"tenant_name": name, **params}
        )
        assert answer.status_code == 200, answer.text
        return answer.json()["tenant_id"]

    create(select=False)
    assert _works_in(client, team.member) == team.id
    created = create()
    assert str(_works_in(client, team.member)) == created


def test_the_list_of_teams_counts_only_for_who_manages(client, team, second):
    client.portal.call(_person, team.member.id)
    agent = client.portal.call(_person, team.member.id)
    client.portal.call(add_user_to_tenant, agent.id, second.id, second.owner.id)

    def counts(**kwargs):
        teams = _as(client, team.member).get("/api/v1/permissions/tenants/me", **kwargs).json()
        return {t["id"]: (t["member_count"], t["waiting_requests"]) for t in teams}

    # Its owner, admin and member, and the person who asks. Their agent does not count.
    assert counts() == {str(team.id): (None, None), str(second.id): (4, 0)}
    assert set(counts(headers=MCP).values()) == {(None, None)}
