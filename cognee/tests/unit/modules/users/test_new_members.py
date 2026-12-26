"""Adding several people to a team at once, and who may see who is in it.

The contract: whoever manages a team picks from the approved accounts, and adds them with their
levels and datasets in one step that happens as a whole or not at all; and everybody in the
team, but no agent, system account or AI tool without the admin scope, sees who is in it.
"""

from types import SimpleNamespace
from uuid import uuid4

import pytest

from cognee.modules.data.methods import create_authorized_dataset
from cognee.modules.users.api_key import hash_api_key as hashing
from cognee.modules.users.methods import get_user
from cognee.modules.users.permissions.methods import get_dataset_grants
from cognee.modules.users.system_accounts.mcp_server import SECRET_HEADER
from cognee.tests.unit.modules.users.test_account_approval import (
    MCP,
    SETTINGS,
    _as,
    _switch_on,
    _use_database,
    _with_key,
    _world,
)
from cognee.tests.unit.modules.users.test_system_accounts import _create as _system_account

TENANTS = "/api/v1/permissions/tenants"
SECRET = "the shared secret"
FROM_MCP = {**MCP, SECRET_HEADER: SECRET}


@pytest.fixture(autouse=True, scope="module")
def _isolated_db():
    _use_database("test_new_members")


@pytest.fixture(autouse=True)
def _settings(monkeypatch):
    monkeypatch.setattr(hashing, "HASH_API_KEY", True)
    _switch_on(monkeypatch, {**SETTINGS, "MCP_SERVER_SECRET": SECRET})


@pytest.fixture
def client():
    from fastapi.testclient import TestClient

    from cognee.api.client import app

    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client


@pytest.fixture
def team(client):
    """The team of ``_world``, two approved people outside of it, and a dataset of two owners."""

    async def _prepare():
        world = await _world()
        other = await _world()
        return SimpleNamespace(
            world=world,
            people=[world.teamless, other.member],
            dataset=(await create_authorized_dataset(f"notes-{uuid4()}", world.owner)).id,
            of_member=(await create_authorized_dataset(f"own-{uuid4()}", world.member)).id,
        )

    return client.portal.call(_prepare)


def _path(team, name="new-members") -> str:
    return f"{TENANTS}/{team.world.team_id}/{name}"


def _add(client, team, requester, members, shares=()):
    body = {
        "members": [{"userId": str(id_), "access": access} for id_, access in members],
        "shares": [{"datasetId": str(id_), "permissions": names} for id_, names in shares],
    }
    return _as(client, requester)("POST", _path(team), json=body)


def _levels(client, team) -> dict[str, str]:
    answer = _as(client, team.world.owner)("GET", _path(team, "members"))
    assert answer.status_code == 200, answer.text
    return {member["id"]: member["access"] for member in answer.json()["members"]}


def test_whoever_manages_the_team_picks_from_the_approved_accounts(client, team):
    world = team.world
    account = _system_account(client, world)
    for person, may_make_admins in ((world.owner, True), (world.admin, False)):
        choices = _as(client, person)("GET", _path(team)).json()
        assert choices["team"]["id"] == str(world.team_id)
        assert choices["may_make_admins"] is may_make_admins
        emails = [one["email"] for one in choices["accounts"]]
        assert emails == sorted(emails)
        offered = {one["id"] for one in choices["accounts"]}
        assert {str(one.id) for one in team.people} <= offered
        in_team = {world.owner, world.admin, world.member}
        left_out = {str(one.id) for one in in_team | {world.waiting, world.rejected}}
        assert not offered & (left_out | {account["id"]})

    datasets = _as(client, world.owner)("GET", _path(team)).json()["datasets"]
    assert [(one["id"], one["owner"], one["team_permissions"]) for one in datasets] == [
        (str(team.dataset), world.owner.email, [])
    ]
    assert _as(client, world.member)("GET", _path(team)).status_code == 403


def test_people_are_added_with_their_levels_and_datasets(client, team):
    world, [teamless, elsewhere] = team.world, team.people
    answer = _add(
        client,
        team,
        world.owner,
        [(teamless.id, "read"), (elsewhere.id, "admin")],
        [(team.dataset, ["read", "write"])],
    )
    assert answer.status_code == 200, answer.text
    added = {one["id"]: one["access"] for one in answer.json()["members"]}
    assert (added[str(teamless.id)], added[str(elsewhere.id)]) == ("read", "admin")

    given = client.portal.call(get_dataset_grants, team.dataset).grants
    for person in team.people:
        held = [permission for name, permission in given if name == f"user:{person.id}"]
        assert held == ["read", "write"]

    # Who worked in no team works in this one now; the other one changes when they want to.
    assert client.portal.call(get_user, teamless.id).tenant_id == world.team_id
    assert client.portal.call(get_user, elsewhere.id).tenant_id == elsewhere.tenant_id

    # The admin level is real.
    assert _as(client, elsewhere)("GET", _path(team)).status_code == 200


def test_one_refusal_adds_nobody(client, team):
    world, [person, other] = team.world, team.people
    before = _levels(client, team)
    grants = client.portal.call(get_dataset_grants, team.dataset)
    fine, share = (person.id, "read"), (team.dataset, ["read"])
    for requester, members, shares, code in (
        (world.owner, [], [share], 400),
        (world.owner, [fine, (person.id, "write")], [share], 400),
        (world.owner, [fine], [share, share], 400),
        (world.owner, [fine], [(team.dataset, [])], 400),
        (world.owner, [fine, (world.member.id, "read")], [share], 409),
        (world.owner, [fine, (world.waiting.id, "read")], [share], 404),
        (world.owner, [fine, (world.rejected.id, "read")], [share], 404),
        (world.owner, [fine, (uuid4(), "read")], [share], 404),
        # Somebody else's dataset.
        (world.owner, [fine], [share, (team.of_member, ["read"])], 410),
        (world.owner, [fine], [share, (uuid4(), ["read"])], 410),
        (world.admin, [fine, (other.id, "admin")], [], 403),
        (world.member, [fine], [], 403),
    ):
        answer = _add(client, team, requester, members, shares)
        assert answer.status_code == code, (members, shares, answer.text)
        assert _levels(client, team) == before
        assert client.portal.call(get_dataset_grants, team.dataset) == grants


def test_everybody_in_the_team_sees_who_is_in_it(client, team):
    world = team.world
    account = _system_account(client, world, access="read")
    answer = _as(client, world.member)("GET", _path(team, "members"))
    assert answer.status_code == 200, answer.text
    seen = answer.json()
    assert (seen["may_manage"], seen["may_make_admins"]) == (False, False)
    assert seen["members"][0]["id"] == str(world.owner.id)
    names = [one["name"] for one in seen["members"][1:]]
    assert names == sorted(names)
    assert {one["id"]: (one["kind"], one["access"]) for one in seen["members"]} == {
        str(world.owner.id): ("person", "admin"),
        str(world.admin.id): ("person", "admin"),
        str(world.member.id): ("person", "write"),
        account["id"]: ("system", "read"),
    }
    assert [one["id"] for one in seen["members"] if one["is_you"]] == [str(world.member.id)]
    assert set(seen["members"][0]) == {"id", "name", "kind", "is_owner", "is_you", "access"}
    assert seen["mcp"] is None
    assert _as(client, team.people[0])("GET", _path(team, "members")).status_code == 403


def test_who_manages_sees_what_the_ai_tools_of_the_members_may_do(client, team):
    world, as_owner = team.world, _as(client, team.world.owner)
    path = _path(team, f"users/{world.member.id}/access")
    assert as_owner("PATCH", path, json={"mcp_scope": "read"}).status_code == 200
    settings = {"enabled": True, "default_scope": "off"}
    assert as_owner("PUT", _path(team, "mcp"), json=settings).status_code == 200
    seen = as_owner("GET", _path(team, "members")).json()
    scopes = {one["id"]: one["mcp_scope"] for one in seen["members"]}
    assert (scopes[str(world.member.id)], scopes[str(world.admin.id)]) == ("read", None)
    assert seen["mcp"] == settings


def test_no_agent_and_no_ai_tool_without_the_admin_scope_sees_the_members(client, team):
    person = _as(client, team.world.owner)
    agent = person("POST", "/api/v1/agents/create?name=helper").json()["agentApiKey"]
    key = person("POST", "/api/v1/auth/api-keys", json={"name": "x"}).json()["key"]
    for send in (_with_key(client, agent), _with_key(client, key, FROM_MCP)):
        assert send("GET", _path(team, "members")).status_code == 403
        assert send("GET", _path(team)).status_code == 403
