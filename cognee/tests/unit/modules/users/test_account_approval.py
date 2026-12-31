"""Approval of accounts and requests to join a team, with ACCOUNT_APPROVAL on.

The contract: nobody uses anything before a server administrator has approved the account and
the person is in a team, whichever way they come in; there is always an administrator; one
decision counts of two made at once; and every one leaves a row that cannot be changed.
Accounts sign in with real credentials here, since that is what is tested.
"""

import asyncio
import importlib
import json
import pathlib
import re
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, update
from sqlalchemy.exc import DatabaseError
from starlette.datastructures import Headers

import cognee
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.call_log.methods import record_call
from cognee.modules.users.approval.accounts import approve_account, block_account, reject_account
from cognee.modules.users.approval.administrators import (
    claim_first_administrator,
    ensure_administrator,
    set_administrator,
)
from cognee.modules.users.approval.errors import LastAdministratorError, RequestConflictError
from cognee.modules.users.approval.sign_ins import _record
from cognee.modules.users.approval.startup import prepare_account_approval
from cognee.modules.users.approval.team_requests import (
    decide_team_request,
    list_own_requests,
    request_teams,
    set_team_accepts_requests,
)
from cognee.modules.users.authentication.get_client_auth_backend import get_client_auth_backend
from cognee.modules.users.authentication.refresh_token import (
    create_refresh_token,
    redeem_refresh_token,
)
from cognee.modules.users.methods import create_user, get_user, get_user_by_email
from cognee.modules.users.methods.get_authenticated_websocket_user import (
    get_authenticated_websocket_user,
)
from cognee.modules.users.methods.get_or_create_provider_user import get_or_create_provider_user
from cognee.modules.users.models import AccessEvent, TeamJoinRequest, User, UserTenant
from cognee.modules.users.team_access import set_member_access
from cognee.modules.users.tenants.methods import create_tenant, remove_user_from_tenant

SETTINGS = {
    "ACCOUNT_APPROVAL": "true",
    "LOGIN_GITHUB_CLIENT_ID": "github-client",
    "LOGIN_GITHUB_CLIENT_SECRET": "github-secret",
    "LOGIN_REDIRECT_URI": "https://api.example.test/api/v1/auth/provider-callback",
    "LOGIN_UI_URL": "https://ui.example.test",
    "LOGIN_GITHUB_ORGANIZATION": "example",
}
MCP = {"X-Cognee-Client": "mcp"}
_ROUTES = pathlib.Path(__file__).resolve().parents[3] / "journeys" / "api_routes_snapshot.json"
_SYSTEM_ROOT = pathlib.Path(__file__).resolve().parents[3] / ".cognee_system"
ACCOUNT = "/api/v1/account"
ACCOUNTS = "/api/v1/accounts"
TEAMS = "/api/v1/permissions/tenants"


def _use_database(name: str) -> None:
    from cognee.infrastructure.databases.relational.create_relational_engine import (
        create_relational_engine,
    )

    cognee.config.system_root_directory(str(_SYSTEM_ROOT / name))
    create_relational_engine.cache_clear()

    async def _create():
        await get_relational_engine().delete_database()
        await get_relational_engine().create_database()

    asyncio.run(_create())
    create_relational_engine.cache_clear()


@pytest.fixture(autouse=True, scope="module")
def _isolated_db():
    _use_database("test_account_approval")


def _switch_on(monkeypatch, settings: dict[str, str]) -> None:
    for name, value in settings.items():
        monkeypatch.setenv(name, value)
    # Whatever an earlier test left it at.
    module = importlib.import_module("cognee.modules.users.methods.get_authenticated_user")
    monkeypatch.setattr(module, "REQUIRE_AUTHENTICATION", True)


@pytest.fixture(autouse=True)
def _settings(monkeypatch):
    _switch_on(monkeypatch, SETTINGS)


@pytest.fixture
def empty_server():
    """A database of its own, for what depends on who was there first."""
    _use_database("test_account_approval_first")
    yield
    _use_database("test_account_approval")


@pytest.fixture
def client():
    from cognee.api.client import app

    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client


def _address() -> str:
    return f"{uuid4()}@example.com"


async def _first_login(email: str | None = None) -> User:
    """What the callback of a provider login does with the address it was given."""
    user = await get_or_create_provider_user(email or _address())
    await claim_first_administrator(user)
    return await get_user(user.id)


async def _world() -> SimpleNamespace:
    """A team that accepts requests, and a person in every state."""
    administrator = await _first_login()
    if not administrator.is_superuser:
        async with get_relational_engine().get_async_session() as session:
            known = await session.scalar(select(User.id).where(User.is_superuser.is_(True)))
        await approve_account(administrator.id, await get_user(known))
        await set_administrator(administrator.id, True, await get_user(known))
        administrator = await get_user(administrator.id)

    async def _person(in_team: bool = True) -> User:
        person = await _first_login()
        await approve_account(person.id, administrator)
        if in_team:
            await request_teams(await get_user(person.id), [team_id])
            [request] = await list_own_requests(person)
            await decide_team_request(team_id, UUID(request["id"]), owner, access="write")
        return await get_user(person.id)

    owner = await _first_login()
    await approve_account(owner.id, administrator)
    team_id = await create_tenant(f"Team {uuid4()}", owner.id)
    await set_team_accepts_requests(team_id, True, owner)
    admin = await _person()
    await set_member_access(team_id, admin.id, owner.id, {"access": "admin"})
    rejected = await _first_login()
    await reject_account(rejected.id, administrator, "Who are you?")
    return SimpleNamespace(
        team_id=team_id,
        administrator=await get_user(administrator.id),
        owner=await get_user(owner.id),
        admin=await get_user(admin.id),
        member=await _person(),
        teamless=await _person(in_team=False),
        waiting=await _first_login(),
        rejected=await get_user(rejected.id),
    )


@pytest.fixture
def world(client):
    return client.portal.call(_world)


def _as(client, person, headers=None):
    """Requests with the person's access token, as they come from the web UI or the MCP server."""
    token = client.portal.call(get_client_auth_backend().get_strategy().write_token, person)

    def send(method, path, **kwargs):
        client.cookies.clear()
        sent = {"Authorization": f"Bearer {token}", **(headers or {})}
        return client.request(method, path, headers=sent, **kwargs)

    return send


def _with_key(client, key, headers=None):
    def send(method, path, **kwargs):
        client.cookies.clear()
        return client.request(method, path, headers={"X-Api-Key": key, **(headers or {})}, **kwargs)

    return send


def _state(client, person) -> tuple[bool, str | None]:
    user = client.portal.call(get_user, person.id)
    return user.is_active, user.account_status


async def _events(**conditions) -> list[AccessEvent]:
    async with get_relational_engine().get_async_session() as session:
        rows = await session.scalars(
            select(AccessEvent).filter_by(**conditions).order_by(AccessEvent.id)
        )
        return list(rows.all())


def _actions(client, **conditions) -> list[str]:
    return [event.action for event in client.portal.call(lambda: _events(**conditions))]


# --- What a state allows -----------------------------------------------------------------------


def _routes() -> list[tuple[str, str]]:
    routes = (route.split(" ", 1) for route in json.loads(_ROUTES.read_text()))
    return [(method, re.sub(r"{[^}]*}", str(uuid4()), path)) for method, path in routes]


# For anybody, signed in or not: how to sign in, the server's health, and the protocols that
# prove who is calling in another way. Every other route is called below.
_PUBLIC = re.compile(
    r"/|/health.*|/omp/info|/api/v1/slack/.*|/api/v1/auth/(login|logout|refresh|register|providers"
    r"|provider-login|provider-callback|mcp-login|mcp-token|forgot-password|reset-password"
    r"|request-verify-token|verify|options|sign-up(/again|/confirm)?|password-link(/read)?)"
)
_OWN_ACCOUNT = re.compile(r"/api/v1/account(/.*)?")


def _let_through(send, allowed: re.Pattern | None = None) -> dict[str, int]:
    answered = {}
    for method, path in _routes():
        if _PUBLIC.fullmatch(path) or _OWN_ACCOUNT.fullmatch(path):
            continue
        if allowed is not None and allowed.fullmatch(f"{method} {path}"):
            continue
        status = send(method, path, json={}).status_code
        if status not in (401, 403):
            answered[f"{method} {path}"] = status
    return answered


def test_the_public_routes_are_the_ones_without_a_sign_in(client):
    """So that no route is left out of the tests below by mistake."""
    for method, path in _routes():
        if path.startswith("/api/v1/integrations/") or _PUBLIC.fullmatch(path):
            continue
        client.cookies.clear()
        status = client.request(method, path, json={}).status_code
        assert status == 401, f"{method} {path}"


@pytest.mark.parametrize("state", ["waiting", "rejected"])
@pytest.mark.parametrize("headers", [None, MCP], ids=["web", "mcp"])
def test_an_account_that_is_not_approved_can_use_nothing(client, world, state, headers):
    person = getattr(world, state)
    assert _let_through(_as(client, person, headers)) == {}

    refused = _as(client, person, headers)("GET", "/api/v1/datasets")
    assert "waiting" in refused.text if state == "waiting" else "refused" in refused.text
    account = _as(client, person, headers)("GET", ACCOUNT).json()
    assert (account["status"], account["team_id"]) == (state, None)
    assert account["reason"] == ("Who are you?" if state == "rejected" else None)


# What somebody in no team may do: read and change their own account, and get into a team.
_WITHOUT_TEAM = re.compile(
    r"(GET|PATCH) /api/v1/users/me|GET /api/v1/auth/me|PUT /api/v1/auth/password|GET /api/v1/permissions/tenants/me"
    r"|POST /api/v1/permissions/tenants/select|POST /api/v1/activity/calls"
)


@pytest.mark.parametrize("headers", [None, MCP], ids=["web", "mcp"])
def test_without_a_team_there_is_only_the_way_into_one(client, world, headers):
    send = _as(client, world.teamless, headers)
    assert _let_through(send, _WITHOUT_TEAM) == {}
    assert "not working in a team" in send("GET", "/api/v1/datasets").text
    assert send("GET", "/api/v1/users/me").status_code == 200
    assert send("GET", f"{TEAMS}/me").json() == []


# What an administrator in no team may do besides: what the pages about the server ask for.
# (/users/{id} is for superusers and asks for no team.)
_ADMINISTRATOR_WITHOUT_TEAM = re.compile(
    _WITHOUT_TEAM.pattern
    + r"|[A-Z]+ /api/v1/((system-)?accounts|connections|notifications|mail|login-settings|records"
    r"|backups)(/.*)?|(GET|POST) /api/v1/permissions/tenants|(GET|PATCH|DELETE) /api/v1/users/[0-9a-f-]{36}"
)
_ID = "[0-9a-f-]{36}"
_ON_THE_WEB = re.compile(
    r"GET /api/v1/activity/calls|(GET|PUT) /api/v1/contact|GET /api/v1/integrations/sources"
    rf"|PUT /api/v1/integrations/sources/services/{_ID}/hidden"
    rf"|POST /api/v1/integrations/sources/requests/{_ID}/reject"
    rf"|DELETE /api/v1/integrations/sources/wishes/{_ID}"
    r"|GET /api/v1/integrations/mcp/sources|POST /api/v1/integrations/mcp/sources/check"
    rf"|(PUT|DELETE) /api/v1/integrations/mcp/sources/{_ID}"
    rf"|(GET /api/v1/integrations/mcp/sources/{_ID}/tools)"
    rf"|POST /api/v1/integrations/mcp/sources/{_ID}/(call|try)"
    rf"|DELETE /api/v1/integrations/mcp/sources/{_ID}/pending"
    rf"|PUT /api/v1/integrations/mcp/sources/{_ID}/on"
    rf"|GET /api/v1/integrations/mcp/images/{_ID}"
)
NO_TEAM = "not working in a team"


def test_an_administrator_in_no_team_opens_the_pages_about_the_server(client, world):
    """In the web UI these routes and no others, and with an AI tool none of them."""
    assert world.administrator.tenant_id is None
    send = _as(client, world.administrator)
    routes = [one for one in _routes() if _ON_THE_WEB.fullmatch(" ".join(one))]
    assert len(routes) == 17
    statuses = {one: send(*one, json={}).status_code for one in routes}
    # Nothing is refused, and what an empty request lacks or names is said.
    assert set(statuses.values()) <= {200, 400, 404}, statuses
    allowed = re.compile(f"{_ADMINISTRATOR_WITHOUT_TEAM.pattern}|{_ON_THE_WEB.pattern}")
    assert _let_through(send, allowed) == {}

    through_mcp = _as(client, world.administrator, MCP)
    for one in routes:
        assert NO_TEAM in through_mcp(*one, json={}).text, one


def test_the_keys_of_an_administrator_in_no_team_open_nothing_more(client, world):
    send = _as(client, world.member)
    key = send("POST", "/api/v1/auth/api-keys", json={"name": "script"}).json()["key"]
    agent = send("POST", "/api/v1/agents/create?name=helper").json()["agentApiKey"]
    client.portal.call(set_administrator, world.member.id, True, world.administrator)
    client.portal.call(remove_user_from_tenant, world.member.id, world.team_id, world.owner.id)
    routes = [one for one in _routes() if _ON_THE_WEB.fullmatch(" ".join(one))]
    for headers in (None, MCP):
        for one in routes:
            assert NO_TEAM in _with_key(client, key, headers)(*one, json={}).text, one
            assert _with_key(client, agent, headers)(*one, json={}).status_code == 401, one


def test_an_administrator_in_no_team_gets_no_calls_of_a_team(client, world):
    connection_id = uuid4()

    async def _call(user_id, tenant_id):
        await record_call(
            user_id=user_id,
            tenant_id=tenant_id,
            connection_id=connection_id,
            source="mcp",
            action="recall",
            problem=None,
            duration_ms=1,
        )

    client.portal.call(_call, world.member.id, world.team_id)
    path = "/api/v1/activity/calls"
    # The call is there for who manages the team.
    of_owner = _as(client, world.owner)("GET", path, params={"connection_id": connection_id})
    assert of_owner.json()["total"] == 1

    send = _as(client, world.administrator)
    for which in (
        {"connection_id": connection_id},
        {"user_id": world.member.id},
        {"after": of_owner.json()["calls"][0]["id"]},
        {},
    ):
        answer = send("GET", path, params=which)
        assert answer.status_code == 200, answer.text
        body = answer.json()
        assert (body["calls"], body["total"], body["people"]) == ([], 0, None), which
    client.portal.call(_call, world.administrator.id, None)
    assert send("GET", path).json()["total"] == 1


def test_an_administrator_in_no_team_sets_the_contact(client, world):
    send = _as(client, world.administrator)
    contact = {"address": "help@example.com"}
    assert send("PUT", "/api/v1/contact", json=contact).json() == contact
    assert send("GET", "/api/v1/contact").json() == contact
    assert _as(client, world.owner)("PUT", "/api/v1/contact", json=contact).status_code == 403


def test_an_administrator_in_no_team_answers_and_hides_a_service(client, world):
    sources = "/api/v1/integrations/sources"
    asked = _as(client, world.member)("POST", f"{sources}/services/notion/requests", json={})
    assert asked.status_code == 200, asked.text

    def notion(answer):
        assert answer.status_code == 200, answer.text
        return next(one for one in answer.json()["services"] if one["id"] == "notion")

    send = _as(client, world.administrator)
    [asker] = [
        one for one in notion(send("GET", sources))["askers"] if one["email"] == world.member.email
    ]
    after = notion(send("POST", f"{sources}/requests/{asker['id']}/reject", json={"reason": "No"}))
    assert asker not in after["askers"]
    for hidden in (True, False):
        wish = {"hidden": hidden}
        assert (
            notion(send("PUT", f"{sources}/services/notion/hidden", json=wish))["hidden"] is hidden
        )


def test_there_is_no_space_outside_of_teams_for_members_either(client, world):
    send = _as(client, world.member)
    assert send("GET", "/api/v1/datasets").status_code == 200
    refused = send("POST", f"{TEAMS}/select", json={"tenantId": None})
    assert refused.status_code == 400
    assert send("GET", "/api/v1/datasets").status_code == 200


def test_keys_from_before_stop_with_the_approval_and_the_team(client, world):
    """API keys, agents, web sockets and MCP connections all end at the next request."""
    key = _as(client, world.member)("POST", "/api/v1/auth/api-keys", json={"name": "script"})
    agent = _as(client, world.member)("POST", "/api/v1/agents/create?name=helper").json()
    senders = [
        _with_key(client, key.json()["key"]),
        _with_key(client, key.json()["key"], MCP),
        _with_key(client, agent["agentApiKey"]),
        _as(client, world.member, MCP),
    ]
    for send in senders:
        assert send("GET", "/api/v1/datasets").status_code == 200

    client.portal.call(block_account, world.member.id, world.administrator)
    for send in (senders[0], senders[1], senders[3]):
        assert _let_through(send) == {}
    # An agent is an account of its own, and still reads who it is.
    assert _let_through(senders[2], re.compile("(GET|PATCH) /api/v1/users/me")) == {}
    assert "created this agent" in senders[2]("GET", "/api/v1/datasets").text

    client.portal.call(approve_account, world.member.id, world.administrator, None, "rejected")
    for send in senders:
        assert send("GET", "/api/v1/datasets").status_code == 200

    client.portal.call(remove_user_from_tenant, world.member.id, world.team_id, world.owner.id)
    for send in (senders[0], senders[1], senders[3]):
        assert _let_through(send, _WITHOUT_TEAM) == {}
    # An agent of the team has lost its keys with it.
    assert senders[2]("GET", "/api/v1/datasets").status_code == 401


def test_a_web_socket_is_closed_to_them_too(client, world):
    async def _user_for(person):
        token = await get_client_auth_backend().get_strategy().write_token(person)
        socket = SimpleNamespace(
            headers=Headers({"Authorization": f"Bearer {token}"}),
            cookies={},
            query_params={},
            scope={},
        )
        return await get_authenticated_websocket_user(socket)

    assert client.portal.call(_user_for, world.member).id == world.member.id
    for person in (world.waiting, world.rejected, world.teamless):
        assert client.portal.call(_user_for, person) is None


def test_a_waiting_person_can_sign_in_to_see_that(client, world):
    """The browser and the MCP server renew the login; what it opens is tested above."""
    for person in (world.waiting, world.rejected):
        token = client.portal.call(create_refresh_token, person)
        assert client.portal.call(redeem_refresh_token, token).id == person.id


# --- Accounts ----------------------------------------------------------------------------------


def test_the_first_person_to_log_in_is_the_administrator(empty_server):
    async def _run():
        first, second = await _first_login(), await _first_login()
        assert (first.is_superuser, first.is_active, first.account_status) == (True, True, None)
        assert (second.is_superuser, second.is_active, second.account_status) == (
            False,
            False,
            "waiting",
        )

    asyncio.run(_run())


def test_of_two_first_logins_at_once_one_wins(empty_server):
    async def _run():
        people = [await get_or_create_provider_user(_address()) for _ in range(4)]
        claimed = await asyncio.gather(*(claim_first_administrator(user) for user in people))
        assert sorted(claimed) == [False, False, False, True]

    asyncio.run(_run())


def test_a_server_in_use_gets_its_oldest_person_as_administrator(empty_server, monkeypatch):
    async def _run():
        monkeypatch.setenv("ACCOUNT_APPROVAL", "false")
        owner = await get_or_create_provider_user(_address())
        later = await get_or_create_provider_user(_address())
        for person in (owner, later):
            await _record(person, "google", None)
        team_id = await create_tenant("Example", owner.id)
        await prepare_account_approval(can_log_in=True)
        assert not (await get_user(owner.id)).is_superuser

        monkeypatch.setenv("ACCOUNT_APPROVAL", "true")
        for _ in range(2):
            await prepare_account_approval(can_log_in=True)
            after = await get_user(owner.id)
            assert (after.is_superuser, after.is_active, after.tenant_id) == (True, True, team_id)
            other = await get_user(later.id)
            assert (other.is_superuser, other.is_active) == (False, True)
        named = [event for event in await _events() if event.action == "administrator_named"]
        assert [event.user_id for event in named] == [owner.id]

    asyncio.run(_run())


def test_an_account_the_settings_name_is_not_the_first_person(empty_server, monkeypatch):
    """The owner of LOGIN_TEAM_NAME has an account before anybody logged in."""
    monkeypatch.setenv("LOGIN_TEAM_NAME", "Example")
    monkeypatch.setenv("LOGIN_TEAM_OWNER", "owner@example.com")

    async def _start():
        from cognee.modules.users.authentication.provider_login import get_provider_login_config
        from cognee.modules.users.tenants.methods import ensure_login_team, get_login_team_id

        await prepare_account_approval(can_log_in=True)
        await ensure_login_team(await get_provider_login_config())
        # Nobody joins it by logging in.
        assert await get_login_team_id(await get_provider_login_config()) is None

    async def _run():
        await _start()
        await _start()
        owner = await get_user_by_email("owner@example.com")
        assert (owner.is_active, owner.is_superuser) == (True, False)
        first = await _first_login()
        assert (first.is_superuser, first.tenant_id) == (True, None)

    asyncio.run(_run())


def test_the_server_does_not_start_when_nobody_could_approve(empty_server, monkeypatch):
    async def _run():
        with pytest.raises(ValueError, match="no administrator"):
            await ensure_administrator(can_log_in=False)
        await create_user(_address(), "a long enough password", is_superuser=True)
        await ensure_administrator(can_log_in=False)

    asyncio.run(_run())
    monkeypatch.setenv("ACCOUNT_APPROVAL", "yes")
    with pytest.raises(ValueError, match="true or false"):
        asyncio.run(prepare_account_approval(can_log_in=True))


def test_it_needs_authentication(monkeypatch):
    module = importlib.import_module("cognee.modules.users.methods.get_authenticated_user")
    monkeypatch.setattr(module, "REQUIRE_AUTHENTICATION", False)
    with pytest.raises(ValueError, match="needs authentication"):
        asyncio.run(prepare_account_approval(can_log_in=True))


def test_reject_ask_again_approve(client, world):
    decide = _as(client, world.administrator)
    person = _as(client, world.waiting)
    path = f"{ACCOUNTS}/{world.waiting.id}"

    assert decide("POST", f"{path}/reject", json={"reason": "Wrong button"}).status_code == 200
    assert person("GET", ACCOUNT).json()["reason"] == "Wrong button"
    # While rejected, that is all.
    team = {"teamIds": [str(world.team_id)]}
    assert person("POST", f"{ACCOUNT}/team-requests", json=team).status_code == 403
    assert person("POST", f"{ACCOUNT}/request", json={"message": "It is me"}).status_code == 200
    assert person("POST", f"{ACCOUNT}/request", json={}).status_code == 409
    listed = decide("GET", ACCOUNTS).json()["accounts"]
    [mine] = [account for account in listed if account["id"] == str(world.waiting.id)]
    assert (mine["status"], mine["reason"], mine["message"]) == ("waiting", None, "It is me")
    assert decide("POST", f"{path}/approve", json={}).status_code == 200
    assert _state(client, world.waiting) == (True, None)
    assert _actions(client, user_id=world.waiting.id) == [
        "account_requested",
        "account_rejected",
        "account_requested",
        "account_approved",
    ]


def test_an_administrator_approves_a_rejected_account_on_purpose(client, world):
    decide = _as(client, world.administrator)
    path = f"{ACCOUNTS}/{world.rejected.id}/approve"
    # Their page still showed the account as waiting.
    assert decide("POST", path, json={}).status_code == 409
    assert decide("POST", path, json={"seen": "rejected"}).status_code == 200


def test_an_approval_puts_the_person_in_teams(client, world):
    decide = _as(client, world.administrator)
    path = f"{ACCOUNTS}/{world.waiting.id}/approve"
    theirs = client.portal.call(create_tenant, f"Team {uuid4()}", world.administrator.id)
    team, own = str(world.team_id), str(theirs)

    # All of it, or nothing.
    refused = {
        404: [{"teamId": team}, {"teamId": str(uuid4())}],
        403: [{"teamId": own}, {"teamId": team, "access": "admin"}],
    }
    for status, teams in refused.items():
        assert decide("POST", path, json={"teams": teams}).status_code == status
        assert _state(client, world.waiting) == (False, "waiting")

    client.portal.call(request_teams, world.waiting, [world.team_id])
    teams = [{"teamId": team, "access": "write"}, {"teamId": own, "access": "admin"}]
    assert decide("POST", path, json={"teams": teams}).status_code == 200
    answer = decide("GET", ACCOUNTS).json()
    [row] = [account for account in answer["accounts"] if account["id"] == str(world.waiting.id)]
    assert {place["id"] for place in row["teams"]} == {team, own}
    # Their own request to the team is answered with it.
    assert row["requested_teams"] == []
    # Two teams may have the same name.
    owners = {place["id"]: place["owner"] for place in row["teams"]}
    assert owners == {team: world.owner.email, own: world.administrator.email}
    assert owners.items() <= {place["id"]: place["owner"] for place in answer["teams"]}.items()
    may_make_admins = {place["id"]: place["may_make_admins"] for place in answer["teams"]}
    assert (may_make_admins[team], may_make_admins[own]) == (False, True)

    person = _as(client, world.waiting)
    members = {}
    for place in (team, own):
        listed = person("GET", f"{TEAMS}/{place}/members").json()["members"]
        [members[place]] = [member["access"] for member in listed if member["is_you"]]
    assert members == {team: "write", own: "admin"}
    # They work in one of them without choosing it.
    assert person("GET", ACCOUNT).json()["team_id"] in (team, own)


def test_an_approved_account_is_put_in_teams_later(client, world):
    decide = _as(client, world.administrator)
    path = f"{ACCOUNTS}/{world.teamless.id}/approve"
    before = _actions(client, user_id=world.teamless.id)
    later = {"seen": "approved", "teams": [{"teamId": str(world.team_id), "access": "write"}]}
    assert decide("POST", path, json=later).status_code == 200
    # It was not approved a second time.
    assert _actions(client, user_id=world.teamless.id) == [*before, "member_added"]
    added = client.portal.call(lambda: _events(user_id=world.teamless.id))[-1]
    assert (added.tenant_id, added.access) == (world.team_id, "write")
    account = _as(client, world.teamless)("GET", ACCOUNT).json()
    assert (account["status"], account["team_id"]) == ("approved", str(world.team_id))

    waiting = f"{ACCOUNTS}/{world.waiting.id}/approve"
    assert decide("POST", waiting, json=later).status_code == 409
    assert _state(client, world.waiting) == (False, "waiting")
    assert _as(client, world.waiting)("GET", ACCOUNT).json()["since"]


def test_somebody_added_to_their_first_team_works_in_it(client, world):
    add = _as(client, world.owner)
    path = f"/api/v1/permissions/users/{world.teamless.id}/tenants"
    assert add("POST", path, params={"tenant_id": str(world.team_id)}).status_code == 200
    account = _as(client, world.teamless)("GET", ACCOUNT).json()
    assert account["team_id"] == str(world.team_id)


def test_an_account_approved_again_keeps_its_places(client, world):
    decide = _as(client, world.administrator)
    path = f"{ACCOUNTS}/{world.member.id}"
    assert decide("POST", f"{path}/block", json={}).status_code == 200
    again = {"seen": "rejected", "teams": [{"teamId": str(world.team_id), "access": "read"}]}
    assert decide("POST", f"{path}/approve", json=again).status_code == 200
    listed = _as(client, world.member)("GET", f"{TEAMS}/{world.team_id}/members").json()
    assert [m["access"] for m in listed["members"] if m["is_you"]] == ["write"]


def test_of_two_administrators_deciding_at_once_one_does(client, world):
    client.portal.call(set_administrator, world.owner.id, True, world.administrator)

    async def _both():
        return await asyncio.gather(
            approve_account(world.waiting.id, world.administrator),
            reject_account(world.waiting.id, await get_user(world.owner.id)),
            return_exceptions=True,
        )

    results = client.portal.call(_both)
    assert sorted(type(result) for result in results if result) == [RequestConflictError]
    decided = _actions(client, user_id=world.waiting.id)[1:]
    assert decided == [["account_approved"], ["account_rejected"]][results[0] is not None]


def test_there_is_always_an_administrator(client, empty_server):
    async def _run():
        first, second = await _first_login(), await _first_login()
        for change in (set_administrator(first.id, False, first), block_account(first.id, first)):
            with pytest.raises(LastAdministratorError):
                await change
        await approve_account(second.id, first)
        await set_administrator(second.id, True, first)
        second = await get_user(second.id)
        # Each takes the other's right at the same moment.
        results = await asyncio.gather(
            set_administrator(second.id, False, first),
            block_account(first.id, second),
            return_exceptions=True,
        )
        assert [type(result) for result in results if result] == [LastAdministratorError]
        left = [await get_user(user.id) for user in (first, second)]
        assert sum(user.is_superuser and user.is_active for user in left) == 1

    asyncio.run(_run())


def test_a_blocked_administrator_does_not_come_back_as_one(client, world):
    client.portal.call(set_administrator, world.member.id, True, world.administrator)
    client.portal.call(block_account, world.member.id, world.administrator)
    client.portal.call(approve_account, world.member.id, world.administrator, None, "rejected")
    assert client.portal.call(get_user, world.member.id).is_superuser is False


ACCOUNT_DECISIONS = [
    ("GET", ""),
    ("GET", "/history"),
    ("POST", "/{user_id}/approve"),
    ("POST", "/{user_id}/reject"),
    ("POST", "/{user_id}/block"),
    ("PUT", "/{user_id}/administrator"),
    ("DELETE", "/{user_id}/administrator"),
]


def test_every_route_about_accounts_is_in_the_list_above():
    routes = {tuple(route.split(" ", 1)) for route in json.loads(_ROUTES.read_text())}
    about_accounts = {route for route in routes if route[1].startswith(ACCOUNTS)}
    assert about_accounts == {(method, ACCOUNTS + path) for method, path in ACCOUNT_DECISIONS}


def _refusals(send, person) -> set[int]:
    return {
        send(method, ACCOUNTS + path.format(user_id=person.id), json={}).status_code
        for method, path in ACCOUNT_DECISIONS
    }


def test_only_administrators_decide_about_accounts(client, world):
    for role in ("owner", "admin", "member", "teamless", "waiting", "rejected"):
        assert _refusals(_as(client, getattr(world, role)), world.waiting) == {403}, role
    # In no team, an administrator does.
    assert world.administrator.tenant_id is None
    assert 403 not in _refusals(_as(client, world.administrator), world.waiting)


def test_through_mcp_an_administrator_needs_the_admin_scope(client, world):
    # Without a team there is nobody to give them the scope.
    assert _refusals(_as(client, world.administrator, MCP), world.waiting) == {403}
    client.portal.call(set_administrator, world.owner.id, True, world.administrator)
    send = _as(client, client.portal.call(get_user, world.owner.id), MCP)
    assert _refusals(send, world.waiting) == {403}
    client.portal.call(
        set_member_access, world.team_id, world.owner.id, world.owner.id, {"mcp_scope": "admin"}
    )
    assert send("POST", f"{ACCOUNTS}/{world.waiting.id}/approve", json={}).status_code == 200
    [event] = client.portal.call(
        lambda: _events(user_id=world.waiting.id, action="account_approved")
    )
    assert (event.via, event.actor_email) == ("mcp", world.owner.email)


def test_an_agent_of_an_administrator_decides_nothing(client, world):
    client.portal.call(set_administrator, world.member.id, True, world.administrator)
    send = _as(client, world.member)
    key = send("POST", "/api/v1/agents/create?name=helper").json()["agentApiKey"]
    assert _refusals(_with_key(client, key), world.waiting) == {403}


def test_the_other_ways_to_an_account_are_closed(client, world):
    sign_up = {"email": _address(), "password": "a long enough password"}
    assert client.post("/api/v1/auth/register", json=sign_up).status_code == 403
    send = _as(client, world.administrator)
    path = f"/api/v1/users/{world.waiting.id}"
    for change in ({"is_active": True}, {"is_superuser": True}):
        assert send("PATCH", path, json=change).status_code == 403
    assert send("DELETE", path).status_code == 403
    assert _state(client, world.waiting) == (False, "waiting")


def test_an_address_an_admin_adds_still_waits(client, world):
    email = _address()
    added = _as(client, world.admin)(
        "POST", f"{TEAMS}/{world.team_id}/users", json={"email": email}
    )
    assert added.status_code == 200
    person = client.portal.call(get_user_by_email, email)
    assert _state(client, person) == (False, "waiting")
    # Their first login changes nothing about that.
    assert client.portal.call(_first_login, email).id == person.id
    assert _state(client, person) == (False, "waiting")

    members = _as(client, world.admin)("GET", f"{TEAMS}/{world.team_id}/users").json()
    assert {m["email"]: m["account_status"] for m in members}[email] == "waiting"
    client.portal.call(approve_account, person.id, world.administrator)
    assert _as(client, person)("GET", "/api/v1/datasets").status_code == 200


# --- Teams -------------------------------------------------------------------------------------


def _ask(client, person, *teams, **kwargs):
    body = {"teamIds": [str(team) for team in teams], **kwargs}
    return _as(client, person)("POST", f"{ACCOUNT}/team-requests", json=body)


def _open_requests(client, person, team_id) -> list[dict]:
    return _as(client, person)("GET", f"{TEAMS}/{team_id}/requests").json()["requests"]


def test_several_teams_at_the_first_login(client, world):
    other_id = client.portal.call(create_tenant, f"Other {uuid4()}", world.owner.id, False)
    closed_id = client.portal.call(create_tenant, f"Closed {uuid4()}", world.owner.id, False)
    client.portal.call(set_team_accepts_requests, other_id, True, world.owner)

    listed = _as(client, world.waiting)("GET", f"{ACCOUNT}/teams").json()
    assert {str(world.team_id), str(other_id)} <= {team["id"] for team in listed}
    assert str(closed_id) not in {team["id"] for team in listed}
    assert {key for team in listed for key in team} == {"id", "name"}

    # All of them or none.
    assert _ask(client, world.waiting, world.team_id, closed_id).status_code == 404
    assert _as(client, world.waiting)("GET", f"{ACCOUNT}/team-requests").json() == []
    assert _ask(client, world.waiting, world.team_id, other_id, message="Hi").status_code == 200
    assert _ask(client, world.waiting, world.team_id).status_code == 409

    # The teams see it once the account is approved.
    assert _open_requests(client, world.owner, world.team_id) == []
    account = _as(client, world.owner)("GET", ACCOUNT).json()
    assert account["waiting_team_requests"] == 0
    client.portal.call(approve_account, world.waiting.id, world.administrator)
    [request] = _open_requests(client, world.owner, world.team_id)
    assert (request["email"], request["message"]) == (world.waiting.email, "Hi")
    assert _as(client, world.owner)("GET", ACCOUNT).json()["waiting_team_requests"] == 1


def test_a_team_does_not_decide_about_an_account_that_is_not_approved(client, world):
    _ask(client, world.waiting, world.team_id)
    [mine] = _as(client, world.waiting)("GET", f"{ACCOUNT}/team-requests").json()
    accept = f"{TEAMS}/{world.team_id}/requests/{mine['id']}/accept"
    answer = _as(client, world.owner)("POST", accept, json={"access": "write"})
    assert answer.status_code == 404


@pytest.mark.parametrize("access", ["read", "write"])
def test_accepting_opens_the_team_at_that_level(client, world, access):
    _ask(client, world.teamless, world.team_id)
    [request] = _open_requests(client, world.admin, world.team_id)
    path = f"{TEAMS}/{world.team_id}/requests/{request['id']}"
    accepted = _as(client, world.admin)("POST", f"{path}/accept", json={"access": access})
    assert accepted.status_code == 200

    person = _as(client, world.teamless)
    assert person("GET", ACCOUNT).json()["team_id"] == str(world.team_id)
    created = person("POST", "/api/v1/datasets", json={"name": f"new-{uuid4()}"})
    assert created.status_code == (200 if access == "write" else 403)
    again = _as(client, world.owner)("POST", f"{path}/reject", json={})
    assert again.status_code == 409


def test_a_rejected_request_can_be_made_again(client, world):
    for _ in range(2):
        assert _ask(client, world.teamless, world.team_id).status_code == 200
        [request] = _open_requests(client, world.owner, world.team_id)
        path = f"{TEAMS}/{world.team_id}/requests/{request['id']}/reject"
        _as(client, world.owner)("POST", path, json={"reason": "Not yet"})
    mine = _as(client, world.teamless)("GET", f"{ACCOUNT}/team-requests").json()
    assert [(row["state"], row["reason"]) for row in mine] == [("rejected", "Not yet")] * 2
    actions = _actions(client, user_id=world.teamless.id, tenant_id=world.team_id)
    assert actions == ["team_requested", "team_rejected"] * 2


def test_a_member_asks_for_another_team_and_withdraws(client, world):
    other_id = client.portal.call(create_tenant, f"Other {uuid4()}", world.owner.id, False)
    client.portal.call(set_team_accepts_requests, other_id, True, world.owner)
    assert _ask(client, world.member, world.team_id).status_code == 409
    [asked, *_] = _ask(client, world.member, other_id).json()
    withdraw = f"{ACCOUNT}/team-requests/{asked['id']}"
    assert _as(client, world.teamless)("DELETE", withdraw).status_code == 404
    assert _as(client, world.member)("DELETE", withdraw).status_code == 200
    assert _as(client, world.member)("DELETE", withdraw).status_code == 409
    assert _open_requests(client, world.owner, other_id) == []
    assert _actions(client, tenant_id=other_id)[-1] == "team_withdrawn"


def test_of_two_admins_deciding_at_once_one_does(client, world):
    _ask(client, world.teamless, world.team_id)
    [request] = _open_requests(client, world.owner, world.team_id)

    async def _both():
        return await asyncio.gather(
            *(
                decide_team_request(world.team_id, UUID(request["id"]), person, access=access)
                for person, access in ((world.owner, "write"), (world.admin, None))
            ),
            return_exceptions=True,
        )

    results = client.portal.call(_both)
    assert [type(result) for result in results if result] == [RequestConflictError]
    accepted = results[0] is None

    async def _is_member():
        async with get_relational_engine().get_async_session() as session:
            return await session.get(UserTenant, (world.teamless.id, world.team_id)) is not None

    assert client.portal.call(_is_member) == accepted
    decided = _actions(client, user_id=world.teamless.id, tenant_id=world.team_id)[1:]
    assert decided == ["team_accepted" if accepted else "team_rejected"]


def test_two_requests_at_once_are_one(client, world):
    async def _twice():
        return await asyncio.gather(
            *(request_teams(world.teamless, [world.team_id]) for _ in range(2)),
            return_exceptions=True,
        )

    results = client.portal.call(_twice)
    assert [type(result) for result in results if result] == [RequestConflictError]
    assert len(_open_requests(client, world.owner, world.team_id)) == 1


def test_adding_a_person_answers_their_request(client, world):
    _ask(client, world.teamless, world.team_id)
    body = {"email": world.teamless.email}
    _as(client, world.admin)("POST", f"{TEAMS}/{world.team_id}/users", json=body)
    [mine] = _as(client, world.teamless)("GET", f"{ACCOUNT}/team-requests").json()
    assert mine["state"] == "accepted"
    assert _open_requests(client, world.owner, world.team_id) == []


def test_a_request_of_another_team_is_not_found(client, world):
    _ask(client, world.teamless, world.team_id)
    [request] = _open_requests(client, world.owner, world.team_id)
    other_id = client.portal.call(create_tenant, f"Other {uuid4()}", world.admin.id, False)
    path = f"{TEAMS}/{other_id}/requests/{request['id']}/accept"
    assert _as(client, world.admin)("POST", path, json={"access": "read"}).status_code == 404


# --- History -----------------------------------------------------------------------------------


def test_the_history_cannot_be_changed(client, world):
    async def _change(statement):
        async with get_relational_engine().get_async_session() as session:
            await session.execute(statement)
            await session.commit()

    before = client.portal.call(_events)
    assert before
    for statement in (update(AccessEvent).values(reason="nothing"), delete(AccessEvent)):
        with pytest.raises(DatabaseError, match="cannot be changed"):
            client.portal.call(_change, statement)
    assert len(client.portal.call(_events)) == len(before)


def test_a_team_reads_its_own_history_only(client, world):
    client.portal.call(remove_user_from_tenant, world.member.id, world.team_id, world.owner.id)
    for person in (world.owner, world.admin):
        history = _as(client, person)("GET", f"{TEAMS}/{world.team_id}/history?limit=200").json()
        actions = {event["action"] for event in history["events"]}
        assert actions == {
            "team_requests_opened",
            "team_requested",
            "team_accepted",
            "member_access_changed",
            "member_removed",
        }
        assert history["total"] == len(history["events"])
    everything = _as(client, world.administrator)("GET", f"{ACCOUNTS}/history?limit=200").json()
    assert "account_approved" in {event["action"] for event in everything["events"]}
    assert everything["events"][0]["action"] == "member_removed"


def test_a_failed_decision_leaves_no_row(client, world, monkeypatch):
    from sqlalchemy.ext.asyncio import AsyncSession

    before = len(client.portal.call(_events))

    async def _fail(_self):
        raise RuntimeError("the database went away")

    with monkeypatch.context() as patched:
        patched.setattr(AsyncSession, "commit", _fail)
        with pytest.raises(RuntimeError):
            client.portal.call(approve_account, world.waiting.id, world.administrator)
    assert _state(client, world.waiting) == (False, "waiting")
    assert len(client.portal.call(_events)) == before


# --- Off ---------------------------------------------------------------------------------------


def test_with_the_setting_off_nobody_waits(client, monkeypatch):
    monkeypatch.setenv("ACCOUNT_APPROVAL", "false")
    person = client.portal.call(get_or_create_provider_user, _address())
    assert _state(client, person) == (True, None)
    send = _as(client, person)
    assert send("GET", "/api/v1/datasets").status_code == 200
    assert send("GET", ACCOUNT).json()["approval_required"] is False
    assert send("POST", f"{TEAMS}/select", json={"tenantId": None}).status_code == 200
    # What happens is written down either way.
    assert _actions(client, user_id=person.id) == ["account_added"]


def test_no_request_is_left_without_its_person():
    """Requests go with the account, the history stays."""
    [foreign_key] = TeamJoinRequest.__table__.c.user_id.foreign_keys
    assert foreign_key.ondelete == "CASCADE"
    assert not AccessEvent.__table__.foreign_keys
