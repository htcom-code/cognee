"""System accounts: members of a team that are tools.

The contract: only a server administrator makes one and its keys; nobody signs in as one; its
key opens the API only through our MCP server unless the API was allowed; it never manages
anything; and no key is written anywhere but in the one answer that issues it.
"""

import json
import logging
import re
from datetime import datetime, timezone
from uuid import UUID, uuid4

import pytest
from sqlalchemy import delete, func, select, update

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.call_log.models import CallLog
from cognee.modules.data.methods import create_authorized_dataset
from cognee.modules.data.models import Dataset
from cognee.modules.users.approval.administrators import claim_first_administrator
from cognee.modules.users.authentication.get_client_auth_backend import get_client_auth_backend
from cognee.modules.users.authentication.provider_login import ProviderLoginError
from cognee.modules.users.authentication.refresh_token import (
    create_refresh_token,
    redeem_refresh_token,
)
from cognee.modules.users.capabilities.methods import grant_capability
from cognee.modules.users.exceptions import PermissionDeniedError
from cognee.modules.users.methods import get_user
from cognee.modules.users.methods.get_or_create_provider_user import get_or_create_provider_user
from cognee.modules.users.models import User, UserTenant
from cognee.modules.users.models.UserApiKey import UserApiKey
from cognee.modules.users.permissions.methods import authorized_give_permission_on_datasets
from cognee.modules.users.permissions.methods.require_tenant_membership import (
    require_tenant_membership,
)
from cognee.modules.users.system_accounts.mcp_server import SECRET_HEADER
from cognee.tests.unit.modules.users.test_account_approval import (
    _ROUTES,
    _WITHOUT_TEAM,
    ACCOUNT,
    ACCOUNTS,
    MCP,
    SETTINGS,
    TEAMS,
    _as,
    _events,
    _let_through,
    _switch_on,
    _use_database,
    _with_key,
    _world,
)

SYSTEM = "/api/v1/system-accounts"
FROM_MCP = {**MCP, SECRET_HEADER: "the shared secret"}


@pytest.fixture(autouse=True, scope="module")
def _isolated_db():
    _use_database("test_system_accounts")


@pytest.fixture(autouse=True)
def _settings(monkeypatch):
    _switch_on(monkeypatch, {**SETTINGS, "MCP_SERVER_SECRET": FROM_MCP[SECRET_HEADER]})


@pytest.fixture
def client():
    from fastapi.testclient import TestClient

    from cognee.api.client import app

    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client


@pytest.fixture
def world(client):
    return client.portal.call(_world)


def _create(client, world, **fields) -> dict:
    """A system account and a key of it, as an administrator makes them."""
    send = _as(client, world.administrator)
    body = {"name": f"System {uuid4()}", "teamId": str(world.team_id), **fields}
    created = send("POST", SYSTEM, json=body)
    assert created.status_code == 200, created.text
    path = f"{SYSTEM}/{created.json()['id']}"
    issued = send("POST", f"{path}/keys", json={"name": "first"})
    assert issued.status_code == 200, issued.text
    return {"path": path, "name": body["name"], **created.json(), "key": issued.json()["key"]}


def _listed(client, world, account) -> dict:
    accounts = _as(client, world.administrator)("GET", SYSTEM).json()["accounts"]
    return next(row for row in accounts if row["id"] == account["id"])


# --- Keys and where they work ------------------------------------------------------------------


def test_by_default_the_key_opens_nothing_without_our_mcp_server(client, world):
    account = _create(client, world, access="write")
    for headers in (None, MCP, {**MCP, SECRET_HEADER: "a guess"}, {SECRET_HEADER: ""}):
        send = _with_key(client, account["key"], headers)
        assert _let_through(send) == {}
        assert send("GET", ACCOUNT).status_code == 403
        assert "through the MCP server only" in send("GET", "/api/v1/users/me").text
    send = _with_key(client, account["key"], FROM_MCP)
    assert send("GET", "/api/v1/datasets").status_code == 200
    # As the MCP server asks who a key belongs to.
    assert send("GET", "/api/v1/users/me").json()["id"] == account["id"]


def test_without_the_secret_here_it_is_refused_and_the_page_says_so(client, world, monkeypatch):
    account = _create(client, world)
    monkeypatch.delenv("MCP_SERVER_SECRET")
    for headers in (FROM_MCP, {**MCP, SECRET_HEADER: ""}):
        assert _with_key(client, account["key"], headers)(
            "GET", "/api/v1/datasets"
        ).status_code == (403)
    assert _as(client, world.administrator)("GET", SYSTEM).json()["mcp_ready"] is False


def test_the_api_can_be_allowed_and_taken_back(client, world):
    account = _create(client, world)
    admin = _as(client, world.administrator)
    direct = _with_key(client, account["key"])
    for allowed, status in ((True, 200), (False, 403)):
        assert admin("PATCH", account["path"], json={"apiAccess": allowed}).status_code == 200
        assert direct("GET", "/api/v1/datasets").status_code == status
    # A bearer token is not a key, and the secret alone is nobody.
    client.cookies.clear()
    bearer = {"Authorization": f"Bearer {account['key']}", **FROM_MCP}
    assert client.get("/api/v1/datasets", headers=bearer).status_code == 401
    assert client.get("/api/v1/datasets", headers=FROM_MCP).status_code == 401


def test_several_keys_and_ending_one(client, world):
    account = _create(client, world)
    admin = _as(client, world.administrator)
    second = admin("POST", f"{account['path']}/keys", json={"name": "second"}).json()
    first_id = _listed(client, world, account)["keys"][0]["id"]
    assert admin("DELETE", f"{account['path']}/keys/{first_id}").status_code == 200
    assert _with_key(client, account["key"], FROM_MCP)("GET", "/api/v1/datasets").status_code == 401
    assert _with_key(client, second["key"], FROM_MCP)("GET", "/api/v1/datasets").status_code == 200
    # A key of another account is not found under this one.
    other = _create(client, world)
    wrong = f"{account['path']}/keys/{_listed(client, world, other)['keys'][0]['id']}"
    assert admin("DELETE", wrong).status_code == 404


# --- No way to sign in -------------------------------------------------------------------------


def test_there_is_no_way_to_sign_in(client, world):
    account = _create(client, world, apiAccess=True)
    user = client.portal.call(get_user, UUID(account["id"]))
    client.cookies.clear()

    for password in ("!", "", "password", account["key"]):
        form = {"username": user.email, "password": password}
        assert client.post("/api/v1/auth/login", data=form).status_code == 400
    # A session token for it is nobody's, wherever it came from.
    token = client.portal.call(get_client_auth_backend().get_strategy().write_token, user)
    for headers in ({}, FROM_MCP):
        sent = {"Authorization": f"Bearer {token}", **headers}
        assert client.get("/api/v1/datasets", headers=sent).status_code == 401
        assert client.get(ACCOUNT, headers=sent).status_code == 401
    refresh_token = client.portal.call(create_refresh_token, user)
    assert client.portal.call(redeem_refresh_token, refresh_token) is None
    with pytest.raises(ProviderLoginError, match="account_exists"):
        client.portal.call(get_or_create_provider_user, user.email)


def test_neither_a_reset_nor_an_update_gives_it_a_password(client, world):
    from cognee.modules.users.get_user_db import get_user_db_context
    from cognee.modules.users.get_user_manager import get_user_manager_context

    account = _create(client, world, apiAccess=True)

    async def _reset_token() -> str:
        tokens = []
        async with (
            get_relational_engine().get_async_session() as session,
            get_user_db_context(session) as user_db,
            get_user_manager_context(user_db) as manager,
        ):

            async def _keep(_user, token, _request=None):
                tokens.append(token)

            manager.on_after_forgot_password = _keep
            await manager.forgot_password(await manager.get(UUID(account["id"])))
        return tokens[0]

    token = client.portal.call(_reset_token)
    body = {"token": token, "password": "a long enough password"}
    assert client.post("/api/v1/auth/reset-password", json=body).status_code == 400
    itself = _with_key(client, account["key"])
    admin = _as(client, world.administrator)
    for change in ({"password": "a long enough password"}, {"email": "a@example.com"}):
        assert itself("PATCH", "/api/v1/users/me", json=change).status_code == 403
        assert admin("PATCH", f"/api/v1/users/{account['id']}", json=change).status_code == 403


def test_the_mcp_server_in_direct_mode_takes_no_key_of_it(client, world):
    """Its sign-in asks for the owner of a key outside of any API request."""
    from cognee.modules.users.get_user_db import get_user_db_context
    from cognee.modules.users.get_user_manager import get_user_manager_context

    account = _create(client, world, apiAccess=True)

    async def _owner_of_key():
        async with (
            get_relational_engine().get_async_session() as session,
            get_user_db_context(session) as user_db,
            get_user_manager_context(user_db) as manager,
        ):
            return await manager.get_by_token(account["key"])

    assert client.portal.call(_owner_of_key) is None


# --- What it cannot do -------------------------------------------------------------------------


@pytest.mark.parametrize("access", ["read", "write"])
def test_it_never_manages_whatever_it_was_granted(client, world, access):
    account = _create(client, world, access=access, apiAccess=True)
    account_id = UUID(account["id"])
    client.portal.call(
        grant_capability, account_id, world.team_id, ["manage_users", "grant_capabilities"]
    )
    send = _with_key(client, account["key"])
    team = f"{TEAMS}/{world.team_id}"
    refused = [
        ("GET", f"{team}/users", None),
        ("GET", f"{team}/agents", None),
        ("GET", f"{team}/history", None),
        ("POST", f"{team}/users", {"email": "a@example.com"}),
        ("PUT", f"{team}/requests", {"accepts": True}),
        ("PUT", f"{team}/mcp", {"enabled": True, "defaultScope": "write"}),
        ("PATCH", f"{team}/users/{account['id']}/access", {"access": "write"}),
        ("POST", f"{TEAMS}?tenant_name=Mine", None),
        ("POST", f"{TEAMS}/select", {"tenantId": str(world.team_id)}),
        ("POST", "/api/v1/agents/create?name=helper", None),
        ("POST", "/api/v1/auth/api-keys", {"name": "more"}),
        ("GET", ACCOUNTS, None),
        ("GET", SYSTEM, None),
        ("POST", SYSTEM, {"name": "Another", "teamId": str(world.team_id)}),
        ("POST", f"{account['path']}/keys", {}),
        ("PATCH", account["path"], {"apiAccess": True}),
        ("GET", "/api/v1/settings", None),
    ]
    for method, path, body in refused:
        assert send(method, path, json=body).status_code == 403, (method, path)
    # Requests to join are for the signed-in person.
    ask = {"teamIds": [str(world.team_id)]}
    assert send("POST", f"{ACCOUNT}/team-requests", json=ask).status_code == 401
    created = send("POST", "/api/v1/datasets", json={"name": f"new-{uuid4()}"})
    assert created.status_code == (200 if access == "write" else 403)


def test_an_agent_makes_no_join_request_and_no_system_account(client, world):
    key = _as(client, world.member)("POST", "/api/v1/agents/create?name=helper").json()
    send = _with_key(client, key["agentApiKey"])
    ask = {"teamIds": [str(world.team_id)]}
    assert send("POST", f"{ACCOUNT}/team-requests", json=ask).status_code == 401
    assert send("GET", SYSTEM).status_code == 403


def test_it_becomes_no_admin_and_no_administrator(client, world):
    account = _create(client, world)
    access = f"{TEAMS}/{world.team_id}/users/{account['id']}/access"
    owner = _as(client, world.owner)
    for change in ({"access": "admin"}, {"mcpScope": "admin"}):
        assert owner("PATCH", access, json=change).status_code == 400
    named = f"{ACCOUNTS}/{account['id']}/administrator"
    assert _as(client, world.administrator)("PUT", named).status_code == 404
    user = client.portal.call(get_user, UUID(account["id"]))
    assert client.portal.call(claim_first_administrator, user) is False
    people = _as(client, world.administrator)("GET", ACCOUNTS).json()["accounts"]
    assert account["id"] not in {person["id"] for person in people}


ROUTES = [
    ("GET", ""),
    ("GET", "/teams"),
    ("POST", ""),
    ("PATCH", "/{account_id}"),
    ("DELETE", "/{account_id}"),
    ("POST", "/{account_id}/keys"),
    ("DELETE", "/{account_id}/keys/{key_id}"),
]


def test_only_administrators_manage_them(client, world):
    routes = {tuple(route.split(" ", 1)) for route in json.loads(_ROUTES.read_text())}
    assert {r for r in routes if r[1].startswith(SYSTEM)} == {(m, SYSTEM + p) for m, p in ROUTES}

    account = _create(client, world)
    body = {"name": "Another", "teamId": str(world.team_id)}
    paths = [
        (method, SYSTEM + path.format(account_id=account["id"], key_id=uuid4()))
        for method, path in ROUTES
    ]
    for role in ("owner", "admin", "member", "teamless", "waiting", "rejected"):
        send = _as(client, getattr(world, role))
        assert {send(m, p, json=body).status_code for m, p in paths} == {403}, role
    # An administrator's AI tool needs the admin scope, which they have in no team here.
    send = _as(client, world.administrator, MCP)
    assert {send(m, p, json=body).status_code for m, p in paths} == {403}


# --- In the team -------------------------------------------------------------------------------


def test_the_team_sees_it_changes_its_level_and_removes_it(client, world):
    account = _create(client, world, access="write", apiAccess=True)
    owner = _as(client, world.admin)
    members = owner("GET", f"{TEAMS}/{world.team_id}/users").json()
    [listed] = [member for member in members if member["id"] == account["id"]]
    assert (listed["kind"], listed["name"], listed["access"]) == (
        "system",
        account["name"],
        "write",
    )
    send = _with_key(client, account["key"])
    member = f"{TEAMS}/{world.team_id}/users/{account['id']}"
    assert owner("PATCH", f"{member}/access", json={"access": "read"}).status_code == 200
    assert send("POST", "/api/v1/datasets", json={"name": "x"}).status_code == 403
    assert send("GET", "/api/v1/datasets").status_code == 200

    assert owner("DELETE", member).status_code == 200
    assert _let_through(send, re.compile("(GET|PATCH) /api/v1/users/me")) == {}
    # An administrator puts it into a team again.
    back = {"teamId": str(world.team_id), "access": "read"}
    admin = _as(client, world.administrator)
    assert admin("PATCH", account["path"], json=back).status_code == 200
    assert admin("PATCH", account["path"], json=back).status_code == 409
    assert send("GET", "/api/v1/datasets").status_code == 200


def test_only_a_refused_person_is_an_error_in_the_log(client, world, caplog):
    client.portal.call(require_tenant_membership, world.member.id, world.team_id)
    assert "not a member" not in caplog.text
    with pytest.raises(PermissionDeniedError):
        client.portal.call(require_tenant_membership, world.teamless.id, world.team_id)
    assert "not a member" in caplog.text


def test_the_team_sees_agents_and_who_created_them(client, world):
    async def change_keys(change):
        async with get_relational_engine().get_async_session() as session:
            await session.execute(change.where(UserApiKey.user_id == UUID(agent["id"])))
            await session.commit()

    _as(client, world.member)("POST", "/api/v1/agents/create?name=Jira helper")
    path = f"{TEAMS}/{world.team_id}/agents"
    [agent] = _as(client, world.owner)("GET", path).json()
    assert (agent["name"], agent["created_by"]) == ("jira-helper", world.member.email)
    assert (agent["has_key"], agent["last_used_at"]) == (True, None)
    past = datetime(2026, 1, 2, tzinfo=timezone.utc)
    client.portal.call(change_keys, update(UserApiKey).values(expires_at=past, last_used_at=past))
    [agent] = _as(client, world.owner)("GET", path).json()
    assert agent["has_key"] is False and agent["last_used_at"].startswith("2026-01-02")
    client.portal.call(change_keys, delete(UserApiKey))
    [agent] = _as(client, world.owner)("GET", path).json()
    assert (agent["has_key"], agent["last_used_at"]) == (False, None)
    assert _as(client, world.member)("GET", path).status_code == 403


def test_blocking_ends_it_and_can_be_lifted(client, world):
    account = _create(client, world, apiAccess=True)
    admin = _as(client, world.administrator)
    both = [_with_key(client, account["key"]), _with_key(client, account["key"], FROM_MCP)]
    assert admin("POST", f"{ACCOUNTS}/{account['id']}/block", json={}).status_code == 200
    for send in both:
        assert _let_through(send) == {}
        assert send("GET", "/api/v1/datasets").status_code == 403
    assert _listed(client, world, account)["status"] == "blocked"
    approve = f"{ACCOUNTS}/{account['id']}/approve"
    assert admin("POST", approve, json={"seen": "rejected"}).status_code == 200
    assert both[0]("GET", "/api/v1/datasets").status_code == 200


def test_it_does_not_depend_on_who_created_it(client, world):
    from cognee.modules.users.approval.accounts import block_account
    from cognee.modules.users.approval.administrators import set_administrator

    account = _create(client, world)
    client.portal.call(set_administrator, world.owner.id, True, world.administrator)
    owner = client.portal.call(get_user, world.owner.id)
    client.portal.call(block_account, world.administrator.id, owner)
    send = _with_key(client, account["key"], FROM_MCP)
    assert send("GET", "/api/v1/datasets").status_code == 200
    # Back, for the other tests.
    from cognee.modules.users.approval.accounts import approve_account

    client.portal.call(approve_account, world.administrator.id, owner, None, "rejected")


async def _count(model, *conditions) -> int:
    async with get_relational_engine().get_async_session() as session:
        return await session.scalar(select(func.count()).select_from(model).where(*conditions))


def test_deleting_it(client, world):
    account = _create(client, world, access="write", apiAccess=True)
    account_id = UUID(account["id"])
    admin = _as(client, world.administrator)
    owned = _with_key(client, account["key"])(
        "POST", "/api/v1/datasets", json={"name": f"owned-{uuid4()}"}
    ).json()
    refused = admin("DELETE", account["path"])
    assert refused.status_code == 409 and "owns 1 datasets" in refused.text
    assert client.portal.call(_count, User, User.id == account_id) == 1

    async def _give_away():
        async with get_relational_engine().get_async_session() as session:
            dataset = await session.get(Dataset, UUID(owned["id"]))
            dataset.owner_id = world.owner.id
            await session.commit()

    client.portal.call(_give_away)
    assert admin("DELETE", account["path"]).status_code == 200
    for model, column in (
        (User, User.id),
        (UserTenant, UserTenant.user_id),
        (UserApiKey, UserApiKey.user_id),
    ):
        assert client.portal.call(_count, model, column == account_id) == 0
    assert _with_key(client, account["key"])("GET", "/api/v1/datasets").status_code == 401
    # The dataset it made is still there.
    assert client.portal.call(_count, Dataset, Dataset.id == UUID(owned["id"])) == 1


def test_names(client, world):
    send = _as(client, world.administrator)
    account = _create(client, world)
    for name, status in ((account["name"], 409), (" ", 400), ("admin@example.com", 400)):
        body = {"name": name, "teamId": str(world.team_id)}
        assert send("POST", SYSTEM, json=body).status_code == status
    body = {"name": "Nowhere", "teamId": str(uuid4())}
    assert send("POST", SYSTEM, json=body).status_code == 404


# --- Its own keys ------------------------------------------------------------------------------


def test_it_renews_its_own_key_only_when_allowed(client, world):
    account = _create(client, world)
    keys = "/api/v1/auth/api-keys"
    send = _with_key(client, account["key"], FROM_MCP)
    first_id = _listed(client, world, account)["keys"][0]["id"]
    assert send("POST", keys, json={"name": "next"}).status_code == 403
    assert send("DELETE", f"{keys}/{first_id}").status_code == 403

    admin = _as(client, world.administrator)
    admin("PATCH", account["path"], json={"renewsKeys": True})
    issued = send("POST", keys, json={"name": "next"}).json()
    renewed = _with_key(client, issued["key"], FROM_MCP)
    assert renewed("DELETE", f"{keys}/{first_id}").status_code == 200
    assert send("GET", "/api/v1/datasets").status_code == 401
    # The same account with the same limits.
    assert renewed("GET", "/api/v1/users/me").json()["id"] == account["id"]
    assert _with_key(client, issued["key"])("GET", "/api/v1/datasets").status_code == 403
    # Nobody else's key.
    other = _create(client, world)
    other_id = _listed(client, world, other)["keys"][0]["id"]
    assert renewed("DELETE", f"{keys}/{other_id}").status_code == 404


def test_an_ai_tool_makes_no_key_for_a_person(client, world):
    keys = "/api/v1/auth/api-keys"
    for role in ("owner", "member"):
        send = _as(client, getattr(world, role), MCP)
        assert send("POST", keys, json={"name": "x"}).status_code == 403
        assert _as(client, getattr(world, role))("POST", keys, json={}).status_code == 200


# --- What is kept ------------------------------------------------------------------------------


def test_the_history_has_every_step_and_no_key(client, world):
    account = _create(client, world, access="read")
    admin = _as(client, world.administrator)
    owner = _as(client, world.owner)
    member = f"{TEAMS}/{world.team_id}/users/{account['id']}"
    admin("PATCH", account["path"], json={"apiAccess": True, "renewsKeys": True})
    owner("PATCH", f"{member}/access", json={"access": "write"})
    owner("PATCH", f"{member}/access", json={"mcpScope": "read"})
    key_id = _listed(client, world, account)["keys"][0]["id"]
    admin("DELETE", f"{account['path']}/keys/{key_id}")
    admin("POST", f"{ACCOUNTS}/{account['id']}/block", json={"reason": "Old"})
    owner("DELETE", member)
    admin("DELETE", account["path"])

    events = client.portal.call(lambda: _events(user_id=UUID(account["id"])))
    assert [event.action for event in events] == [
        "system_account_created",
        "member_added",
        "key_issued",
        "api_access_on",
        "own_keys_on",
        "member_access_changed",
        "member_mcp_scope_changed",
        "key_revoked",
        "account_blocked",
        "member_removed",
        "system_account_deleted",
    ]
    assert {event.user_email for event in events} == {account["name"]}
    # The team reads its part.
    team = owner("GET", f"{TEAMS}/{world.team_id}/history?limit=200").json()["events"]
    mine = [event["action"] for event in team if event["user_email"] == account["name"]]
    assert mine == [
        "member_removed",
        "member_mcp_scope_changed",
        "member_access_changed",
        "member_added",
    ]


def test_the_audit_record_has_the_keys_of_people_and_of_their_agents(client, world):
    send = _as(client, world.member)
    own = send("POST", "/api/v1/auth/api-keys", json={"name": "laptop"}).json()
    send("DELETE", f"/api/v1/auth/api-keys/{own['id']}")
    agent = send("POST", "/api/v1/agents/create?name=Jira helper").json()
    send("DELETE", f"/api/v1/agents/{agent['agentId']}")

    events = client.portal.call(lambda: _events(user_id=world.member.id))
    keys = [event for event in events if event.action.startswith("key_")]
    assert [(event.action, event.reason) for event in keys] == [
        ("key_issued", "laptop"),
        ("key_revoked", "laptop"),
        ("key_issued", "jira-helper"),
        ("key_revoked", "jira-helper"),
    ]
    assert {event.actor_email for event in keys} == {world.member.email}


def test_a_key_is_written_nowhere(client, world, caplog):
    caplog.set_level(logging.DEBUG)
    account = _create(client, world, apiAccess=True)
    admin = _as(client, world.administrator)
    admin("PATCH", account["path"], json={"renewsKeys": True})
    keys = [account["key"]]
    for headers in (None, FROM_MCP):
        send = _with_key(client, account["key"], headers)
        keys.append(send("POST", "/api/v1/auth/api-keys", json={"name": "next"}).json()["key"])
        assert account["key"] not in send("GET", f"/api/v1/datasets/{uuid4()}/data").text

    async def _rows() -> str:
        from cognee.infrastructure.background_tasks import wait_for_background_tasks

        await wait_for_background_tasks(10)
        async with get_relational_engine().get_async_session() as session:
            calls = (await session.scalars(select(CallLog))).all()
            assert "create_api_key" in {call.action for call in calls}
            events = await _events()
            return repr([vars(row) for row in (*calls, *events)])

    everything = client.portal.call(_rows)
    everything += caplog.text + repr([record.args for record in caplog.records])
    everything += admin("GET", SYSTEM).text + admin("GET", f"{ACCOUNTS}/history?limit=200").text
    for key in keys:
        assert key not in everything


# --- A person's dataset ------------------------------------------------------------------------


def test_it_reads_what_the_team_and_a_person_share_with_it(client, world):
    account = _create(client, world, access="write", apiAccess=True)

    async def _share():
        given = await create_authorized_dataset(f"given-{uuid4()}", world.member)
        private = await create_authorized_dataset(f"private-{uuid4()}", world.member)
        everybody = await create_authorized_dataset(f"team-{uuid4()}", world.owner)
        for permission in ("read", "write", "delete"):
            await authorized_give_permission_on_datasets(
                UUID(account["id"]), [given.id], permission, world.member.id
            )
        await authorized_give_permission_on_datasets(
            world.team_id, [everybody.id], "read", world.owner.id
        )
        return str(given.id), str(private.id), str(everybody.id)

    given, private, everybody = client.portal.call(_share)
    send = _with_key(client, account["key"])
    assert {row["id"] for row in send("GET", "/api/v1/datasets").json()} == {given, everybody}
    assert send("GET", f"/api/v1/datasets/{given}/data").status_code == 200
    assert send("GET", f"/api/v1/datasets/{private}/data").status_code in (403, 404)


def test_whoever_may_share_a_dataset_finds_the_system_accounts_of_the_team(client, world):
    account = _create(client, world)
    dataset = client.portal.call(create_authorized_dataset, f"mine {uuid4()}", world.member)
    path = f"/api/v1/permissions/datasets/{dataset.id}/system-accounts"
    send = _as(client, world.member)
    # Each test has a team of its own.
    assert send("GET", path).json() == [
        {"id": account["id"], "name": account["name"], "permissions": []}
    ]
    for permission in ("read", "write"):
        given = send(
            "POST",
            f"/api/v1/permissions/datasets/{account['id']}?permission_name={permission}",
            json=[str(dataset.id)],
        )
        assert given.status_code == 200
    assert send("GET", path).json()[0]["permissions"] == ["read", "write"]
    assert _as(client, world.owner)("GET", path).status_code == 403


def test_without_approval_it_still_has_nothing_outside_of_its_team(client, world, monkeypatch):
    account = _create(client, world, apiAccess=True)
    remove = f"{TEAMS}/{world.team_id}/users/{account['id']}"
    assert _as(client, world.owner)("DELETE", remove).status_code == 200
    monkeypatch.setenv("ACCOUNT_APPROVAL", "false")
    allowed = re.compile(_WITHOUT_TEAM.pattern)
    assert _let_through(_with_key(client, account["key"]), allowed) == {}
