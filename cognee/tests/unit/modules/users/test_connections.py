"""Connections of AI tools and API keys with limits.

The contract: a connection does what its person allowed and nothing more, in one team, until it
expires or is ended; it never makes or widens another one; and where an administrator is asked
first, nobody gets a connection, or a longer one, without them.
"""

import asyncio
import importlib
import pathlib
from datetime import datetime, timedelta, timezone
from functools import partial
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, update

import cognee
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.data.methods import create_authorized_dataset
from cognee.modules.users.authentication.get_client_auth_backend import get_client_auth_backend
from cognee.modules.users.connections.browser import (
    ToolGrant,
    create_mcp_connection,
    redeem_connection_token,
)
from cognee.modules.users.connections.requests import add_request, get_approved_tool
from cognee.modules.users.methods import create_user, get_user
from cognee.modules.users.models import McpConnection, ServerSetting, User
from cognee.modules.users.models.AccessEvent import AccessEvent
from cognee.modules.users.models.UserApiKey import UserApiKey
from cognee.modules.users.tenants.methods import (
    add_user_to_tenant,
    create_tenant,
    remove_user_from_tenant,
    select_tenant,
)

_SYSTEM_ROOT = str(
    pathlib.Path(__file__).resolve().parents[3] / ".cognee_system" / "test_connections"
)
CONNECTIONS = "/api/v1/connections"
MCP = {"X-Cognee-Client": "mcp"}


async def _ended(user_id, tenant_id) -> list[tuple]:
    async with get_relational_engine().get_async_session() as session:
        rows = await session.execute(
            select(AccessEvent.action, AccessEvent.actor_id).where(
                AccessEvent.user_id == user_id,
                AccessEvent.tenant_id == tenant_id,
                AccessEvent.action.in_(("connection_ended", "key_revoked")),
            )
        )
        return [tuple(row) for row in rows]


@pytest.fixture(autouse=True, scope="module")
def _isolated_db():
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


@pytest.fixture(autouse=True)
def _signs_in(monkeypatch):
    module = importlib.import_module("cognee.modules.users.methods.get_authenticated_user")
    monkeypatch.setattr(module, "REQUIRE_AUTHENTICATION", True)


async def _write(statement):
    async with get_relational_engine().get_async_session() as session:
        await session.execute(statement)
        await session.commit()


@pytest.fixture
def client():
    from cognee.api.client import app

    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client
        test_client.portal.call(_write, delete(ServerSetting))


async def _make_world():
    """A person who works in ``team``, owns ``other``, and an administrator of the server."""
    owner, person = [await create_user(f"{uuid4()}@example.com", "secret") for _ in range(2)]
    administrator = await create_user(f"{uuid4()}@example.com", "secret", is_superuser=True)
    team = await create_tenant(f"team {uuid4()}", owner.id)
    other = await create_tenant(f"other {uuid4()}", person.id)
    await add_user_to_tenant(person.id, team, owner.id)
    datasets = {}
    for name, id_ in (("in other", other), ("in team", team)):
        await select_tenant(person.id, id_)
        datasets[name] = await create_authorized_dataset(name, await get_user(person.id))
    return SimpleNamespace(
        owner=owner,
        person=await get_user(person.id),
        administrator=administrator,
        team=team,
        other=other,
        datasets=datasets,
    )


@pytest.fixture
def world(client):
    return client.portal.call(_make_world)


def _send(client, headers):
    def send(method, path, **kwargs):
        client.cookies.clear()
        return client.request(method, path, headers=headers, **kwargs)

    return send


def _web(client, user):
    """The person's own browser."""
    token = client.portal.call(get_client_auth_backend().get_strategy().write_token, user)
    return _send(client, {"Authorization": f"Bearer {token}"})


def _with_key(client, key):
    return _send(client, {"X-Api-Key": key})


def _ask(client, user, team, access="write", days=30, name="laptop", purpose=None):
    asked = {"name": name, "teamId": str(team), "access": access, "days": days}
    return _web(client, user)("POST", f"{CONNECTIONS}/keys", json=asked | {"purpose": purpose})


def _key(client, user, team, **terms) -> str:
    answer = _ask(client, user, team, **terms)
    assert answer.status_code == 200, answer.text
    return answer.json()["key"]


def _tool(client, user, team, access="write", days=30):
    """A tool that was let in: its connection's id, how it calls, and the MCP server's token."""

    async def make():
        grant = ToolGrant(uuid4(), "A tool", team, access, days)
        token = await create_mcp_connection(user, grant)
        strategy = get_client_auth_backend().get_strategy()
        return grant.id, await strategy.write_token(user, grant.id), token

    id_, access_token, token = client.portal.call(make)
    return id_, _send(client, {"Authorization": f"Bearer {access_token}", **MCP}), token


def _list(client, user) -> dict:
    return _web(client, user)("GET", CONNECTIONS).json()


def _dataset_names(send) -> list[str]:
    return sorted(dataset["name"] for dataset in send("GET", "/api/v1/datasets").json())


def _needs_approval(client, world, method="key", on=True) -> None:
    changed = _web(client, world.administrator)(
        "PUT", f"{CONNECTIONS}/methods/{method}", json={"on": on, "needsApproval": True}
    )
    assert changed.status_code == 204, changed.text


# --- What a connection may do ------------------------------------------------------------------


@pytest.mark.parametrize("kind", ["key", "tool"])
def test_it_works_in_its_own_team_wherever_the_person_works(client, world, kind):
    if kind == "key":
        send = _with_key(client, _key(client, world.person, world.other))
    else:
        _, send, _ = _tool(client, world.person, world.other)

    assert _dataset_names(_web(client, world.person)) == ["in team"]
    assert _dataset_names(send) == ["in other"]
    # Nor does it move the person, or itself, to another team.
    moved = send("POST", "/api/v1/permissions/tenants/select", json={"tenant_id": str(world.team)})
    assert moved.status_code == 403
    assert client.portal.call(get_user, world.person.id).tenant_id == world.team


@pytest.mark.parametrize("kind", ["key", "tool"])
def test_one_that_reads_cannot_write(client, world, kind):
    if kind == "key":
        send = _with_key(client, _key(client, world.person, world.team, access="read"))
    else:
        _, send, _ = _tool(client, world.person, world.team, access="read")

    assert send("GET", "/api/v1/datasets").status_code == 200
    refused = send("POST", "/api/v1/datasets", json={"name": "new"})
    assert refused.status_code == 403
    assert "may only read" in refused.text
    writes = _with_key(client, _key(client, world.person, world.team))
    assert writes("POST", "/api/v1/datasets", json={"name": f"{uuid4()}"}).status_code == 200


@pytest.mark.parametrize("kind", ["key", "tool"])
def test_what_it_does_to_a_dataset_stays_in_its_own_team(client, world, kind):
    if kind == "key":
        send = _with_key(client, _key(client, world.person, world.other))
    else:
        _, send, _ = _tool(client, world.person, world.other)
    own, foreign = (
        f"/api/v1/datasets/{world.datasets[name].id}" for name in ("in other", "in team")
    )

    assert send("GET", "/api/v1/users/me").json()["tenant_id"] == str(world.other)
    assert send("GET", f"{foreign}/data").status_code == 403
    assert send("DELETE", foreign).status_code in (403, 404)
    assert _dataset_names(_web(client, world.person)) == ["in team"]
    assert send("GET", f"{own}/data").status_code == 200
    assert send("DELETE", own).status_code == 200
    assert _dataset_names(send) == []
    # Reading them that way moved nobody.
    assert client.portal.call(get_user, world.person.id).tenant_id == world.team


@pytest.mark.parametrize(("access", "scope"), [("read", "read"), ("write", "write")])
def test_it_says_itself_what_it_may_do(client, world, access, scope):
    _, send, _ = _tool(client, world.person, world.team, access=access)
    assert send("GET", "/api/v1/permissions/mcp").json()["scope"] == scope
    assert _web(client, world.person)("GET", "/api/v1/permissions/mcp").json()["scope"] == "write"


def test_it_manages_no_other_team_and_none_when_it_reads(client, world):
    rename = f"/api/v1/permissions/tenants/{world.other}/requests"
    for team, access, status in (
        (world.team, "write", 403),
        (world.other, "read", 403),
        (world.other, "write", 200),
    ):
        send = _with_key(client, _key(client, world.person, team, access=access))
        answer = send("GET", rename)
        assert answer.status_code == status, (team, access, answer.text)


@pytest.mark.parametrize(("of", "access"), [("team", "write"), ("other", "read")])
def test_it_lists_the_teams_of_a_person_who_manages_one_it_may_not(client, world, of, access):
    _, send, _ = _tool(client, world.person, getattr(world, of), access=access)
    answer = send("GET", "/api/v1/permissions/tenants/me")
    assert answer.status_code == 200, answer.text
    teams = {team["id"]: team["member_count"] for team in answer.json()}
    assert teams == {str(world.team): None, str(world.other): None}


def test_with_a_limit_it_makes_nothing_that_would_outlast_it(client, world):
    for send in (
        _with_key(client, _key(client, world.person, world.team)),
        _tool(client, world.person, world.team)[1],
    ):
        for method, path, body in (
            ("POST", "/api/v1/auth/api-keys", {"json": {"name": "another"}}),
            ("POST", "/api/v1/agents/create", {"params": {"name": "agent"}}),
            ("PATCH", "/api/v1/users/me", {"json": {"password": "another"}}),
            ("GET", CONNECTIONS, {}),
            ("GET", f"{CONNECTIONS}/everybody", {}),
        ):
            answer = send(method, path, **body)
            assert answer.status_code == 403, (method, path, answer.text)


def test_a_key_without_limits_is_as_it_was(client, world):
    created = _web(client, world.person)("POST", "/api/v1/auth/api-keys", json={"name": "old"})
    send = _with_key(client, created.json()["key"])

    assert _dataset_names(send) == ["in team"]
    client.portal.call(select_tenant, world.person.id, world.other)
    assert _dataset_names(send) == ["in other"]
    assert send("POST", "/api/v1/auth/api-keys", json={"name": "another"}).status_code == 200
    # But no key decides about connections.
    assert send("GET", CONNECTIONS).status_code == 403
    (old, _) = sorted(_list(client, world.person)["connections"], key=lambda one: one["name"])[::-1]
    assert (old["name"], old["team"]["id"], old["expires_at"]) == ("old", str(world.other), None)
    assert old["follows_team"] is True


# --- Its life ----------------------------------------------------------------------------------


def test_the_list_says_what_each_is(client, world):
    _key(client, world.person, world.team, access="read", days=None, name="script")
    _tool(client, world.person, world.other)

    found = _list(client, world.person)
    tool, key = found["connections"]
    assert (tool["name"], tool["tool"], tool["method"]) == ("A tool", "A tool", "browser")
    assert (tool["access"], tool["team"]["id"], tool["key_start"]) == (
        "write",
        str(world.other),
        None,
    )
    assert (key["name"], key["tool"], key["method"], key["access"]) == (
        "script",
        None,
        "key",
        "read",
    )
    assert (tool["follows_team"], key["follows_team"]) == (False, False)
    assert key["expires_at"] is None and len(key["key_start"]) == 8
    assert {one["state"] for one in found["connections"]} == {"active"}
    assert {(one["id"], one["may_write"]) for one in found["teams"]} == {
        (str(world.team), True),
        (str(world.other), True),
    }
    assert found["administers"] is False
    assert _list(client, world.owner)["connections"] == []


def test_the_teams_say_what_they_let_ai_tools_do(client, world):
    def told():
        listed = _list(client, world.person)["teams"]
        assert all(one["owner"].endswith("@example.com") for one in listed)
        teams = {one["id"]: one["mcp"] for one in listed}
        return teams[str(world.team)]

    def limit(what, body):
        path = f"/api/v1/permissions/tenants/{world.team}/{what}"
        method = "PUT" if what == "mcp" else "PATCH"
        assert _web(client, world.owner)(method, path, json=body).status_code == 200

    assert told() == {"enabled": True, "scope": "write"}
    limit(f"users/{world.person.id}/access", {"mcp_scope": "read"})
    assert told() == {"enabled": True, "scope": "read"}
    limit("mcp", {"enabled": False, "default_scope": "write"})
    assert told() == {"enabled": False, "scope": "off"}


def test_ending_it_stops_it_at_once(client, world):
    id_, send, token = _tool(client, world.person, world.team)
    key = _with_key(client, _key(client, world.person, world.team))
    assert send("GET", "/api/v1/datasets").status_code == 200
    assert _list(client, world.person)["connections"][1]["last_used_at"] is not None

    assert _web(client, world.owner)("DELETE", f"{CONNECTIONS}/{id_}").status_code == 404
    for one in _list(client, world.person)["connections"]:
        ended = _web(client, world.person)("DELETE", f"{CONNECTIONS}/{one['id']}")
        assert ended.status_code == 204
    assert send("GET", "/api/v1/datasets").status_code == 401
    assert key("GET", "/api/v1/datasets").status_code == 401
    assert client.portal.call(redeem_connection_token, token) is None


def test_it_stops_when_it_expires_and_can_get_a_new_date(client, world):
    id_, send, token = _tool(client, world.person, world.team)
    key = _with_key(client, _key(client, world.person, world.team))
    past = datetime.now(timezone.utc) - timedelta(seconds=1)
    for model in (McpConnection, UserApiKey):
        client.portal.call(
            _write, update(model).where(model.user_id == world.person.id).values(expires_at=past)
        )

    assert send("GET", "/api/v1/datasets").status_code == 401
    assert key("GET", "/api/v1/datasets").status_code == 401
    assert client.portal.call(redeem_connection_token, token) is None
    connections = _list(client, world.person)["connections"]
    assert [one["state"] for one in connections] == ["expired", "expired"]

    changed = _web(client, world.person)(
        "PATCH", f"{CONNECTIONS}/{id_}", json={"days": 7, "name": " Mine "}
    )
    assert changed.status_code == 204
    assert send("GET", "/api/v1/datasets").status_code == 200
    renamed = next(
        one for one in _list(client, world.person)["connections"] if one["id"] == str(id_)
    )
    assert (renamed["name"], renamed["tool"], renamed["state"]) == ("Mine", "A tool", "active")


def test_a_new_password_ends_the_tools(client, world):
    _, send, token = _tool(client, world.person, world.team)
    client.portal.call(
        _write,
        update(User.__table__)
        .where(User.__table__.c.id == world.person.id)
        .values(hashed_password="another"),
    )
    assert send("GET", "/api/v1/datasets").status_code == 401
    assert client.portal.call(redeem_connection_token, token) is None
    person = client.portal.call(get_user, world.person.id)
    assert _list(client, person)["connections"][0]["state"] == "expired"


def test_leaving_the_team_ends_what_was_made_for_it(client, world):
    _, tool, _ = _tool(client, world.person, world.team)
    key = _with_key(client, _key(client, world.person, world.team))
    stays = _with_key(client, _key(client, world.person, world.other))

    client.portal.call(
        remove_user_from_tenant, world.person.id, world.team, world.owner.id, world.owner.id
    )
    assert tool("GET", "/api/v1/datasets").status_code == 401
    assert key("GET", "/api/v1/datasets").status_code == 401
    assert _dataset_names(stays) == ["in other"]

    # The audit record says that they ended, and who ended them.
    assert sorted(client.portal.call(_ended, world.person.id, world.team)) == [
        ("connection_ended", world.owner.id),
        ("key_revoked", world.owner.id),
    ]


def test_its_calls_are_its_own(client, world):
    id_, send, _ = _tool(client, world.person, world.team)
    call = {"tool": "list_datasets", "success": True, "durationMs": 3}
    assert send("POST", "/api/v1/activity/calls", json=call).status_code == 204
    _web(client, world.person)("POST", "/api/v1/datasets", json={"name": f"{uuid4()}"})

    calls = _web(client, world.person)(
        "GET", "/api/v1/activity/calls", params={"connection_id": str(id_)}
    ).json()["calls"]
    assert [one["tool"] for one in calls] == ["list_datasets"]


# --- Asking first ------------------------------------------------------------------------------


def _requests(client, user) -> list[dict]:
    return _list(client, user)["requests"]


def _decide(client, world, request_id, answer, **body):
    return _web(client, world.administrator)(
        "POST", f"{CONNECTIONS}/requests/{request_id}/{answer}", json=body
    )


def test_a_key_that_was_approved_with_less_is_collected_once(client, world):
    _needs_approval(client, world)
    assert _ask(client, world.person, world.team).status_code == 400
    assert _key(client, world.person, world.team, purpose="Nightly report") is None
    (request,) = _requests(client, world.person)
    assert (request["state"], request["purpose"]) == ("waiting", "Nightly report")
    key_path = f"{CONNECTIONS}/requests/{request['id']}/key"
    assert _web(client, world.person)("POST", key_path).status_code == 409

    # Nothing wider, and by nobody else.
    for terms in ({"access": "write", "days": 31}, {"access": "write", "days": None}):
        wide = _decide(client, world, request["id"], "approve", **terms)
        assert (wide.status_code, wide.json()["code"]) == (400, "too_wide")
    own = _web(client, world.person)(
        "POST",
        f"{CONNECTIONS}/requests/{request['id']}/approve",
        json={"access": "read", "days": 7},
    )
    assert own.status_code == 403
    given = _decide(client, world, request["id"], "approve", access="read", days=7, reason="Less")
    assert given.status_code == 204
    again = _decide(client, world, request["id"], "reject")
    assert again.status_code == 409

    (request,) = _requests(client, world.person)
    assert (request["given"], request["reason"]) == ({"access": "read", "days": 7}, "Less")
    assert _web(client, world.administrator)("POST", key_path).status_code == 404
    collected = _web(client, world.person)("POST", key_path)
    assert collected.status_code == 200
    assert _web(client, world.person)("POST", key_path).status_code == 409
    assert _requests(client, world.person) == []
    send = _with_key(client, collected.json()["key"])
    assert send("POST", "/api/v1/datasets", json={"name": "new"}).status_code == 403


def test_no_other_way_leads_to_a_key_without_asking(client, world):
    old = _key(client, world.person, world.team)
    (connection,) = _list(client, world.person)["connections"]
    _needs_approval(client, world)

    web = _web(client, world.person)
    assert web("POST", "/api/v1/auth/api-keys", json={"name": "x"}).status_code == 403
    assert web("POST", "/api/v1/agents/create", params={"name": "x"}).status_code == 403
    # Those there are stay, and may end sooner but not later.
    assert _with_key(client, old)("GET", "/api/v1/datasets").status_code == 200
    path = f"{CONNECTIONS}/{connection['id']}"
    for days, status in ((365, 400), (None, 400), (7, 204), (30, 400)):
        assert web("PATCH", path, json={"days": days}).status_code == status, days


def test_a_way_that_is_off_makes_nothing(client, world):
    _needs_approval(client, world, on=False)
    assert _ask(client, world.person, world.team, purpose="x").status_code == 403
    assert _requests(client, world.person) == []
    refused = _web(client, world.person)(
        "PUT", f"{CONNECTIONS}/methods/key", json={"on": True, "needsApproval": False}
    )
    assert refused.status_code == 403


def test_an_approval_of_a_tool_counts_for_that_tool_once(client, world):
    ask = partial(
        add_request,
        world.person,
        method="browser",
        name="A tool",
        purpose="Notes",
        tenant_id=world.team,
        access="write",
        days=90,
        returns_to="tool.example",
    )
    client.portal.call(ask)
    (request,) = _requests(client, world.person)
    find = partial(client.portal.call, get_approved_tool, world.person)
    assert find("A tool", "tool.example") is None
    assert (
        _decide(client, world, request["id"], "approve", access="write", days=90).status_code == 204
    )
    assert find("A tool", None) is None
    assert find("Another", "tool.example") is None

    approved = find("A tool", "tool.example")
    grant = partial(ToolGrant, uuid4(), "A tool", world.team, "write", 90, approved.id)
    client.portal.call(create_mcp_connection, world.person, grant())
    assert find("A tool", "tool.example") is None
    assert len(_list(client, world.person)["connections"]) == 1


def test_the_person_takes_a_request_back(client, world):
    _needs_approval(client, world)
    _key(client, world.person, world.team, purpose="x")
    (request,) = _requests(client, world.person)
    path = f"{CONNECTIONS}/requests/{request['id']}"
    assert _web(client, world.owner)("DELETE", path).status_code == 404
    assert _web(client, world.person)("DELETE", path).status_code == 204
    assert _requests(client, world.person) == []
    assert _decide(client, world, request["id"], "reject").status_code == 409


def test_an_administrator_sees_and_ends_what_others_have(client, world):
    send = _with_key(client, _key(client, world.person, world.team, name="theirs"))
    web = _web(client, world.administrator)
    everybody = web("GET", f"{CONNECTIONS}/everybody").json()
    theirs = next(
        one for one in everybody["connections"] if one["owner_email"] == world.person.email
    )
    # Two teams may have the same name. Only here are teams of others listed.
    assert theirs["team"]["owner"] == world.owner.email
    (own,) = _list(client, world.person)["connections"]
    assert "owner" not in own["team"]
    assert _web(client, world.owner)("GET", f"{CONNECTIONS}/everybody").status_code == 403

    _needs_approval(client, world)
    _key(client, world.person, world.team, purpose="x")
    (request,) = web("GET", f"{CONNECTIONS}/everybody").json()["requests"]
    assert request["team"]["owner"] == world.owner.email

    path = f"{CONNECTIONS}/everybody/{theirs['id']}"
    assert _web(client, world.owner)("DELETE", path).status_code == 403
    assert web("DELETE", path).status_code == 204
    assert send("GET", "/api/v1/datasets").status_code == 401


def test_nobody_gets_a_key_that_may_do_more_than_they(client, world):
    limited = _web(client, world.owner)(
        "PATCH",
        f"/api/v1/permissions/tenants/{world.team}/users/{world.person.id}/access",
        json={"access": "read"},
    )
    assert limited.status_code == 200
    wide = _ask(client, world.person, world.team)
    assert (wide.status_code, wide.json()["code"]) == (400, "too_wide")
    assert _ask(client, world.person, world.team, access="read").status_code == 200
    assert _ask(client, world.owner, world.other, access="read").status_code == 404
