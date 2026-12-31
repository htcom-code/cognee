"""Every route is known to manage a team or not, and every one that does asks for the admin level.

A new route fails ``test_every_route_is_classified`` until somebody decides which it is. One
that manages gets an entry in ``MANAGING``, and is then called at every level: by a person,
with an API key, by an agent account and through MCP.
"""

import asyncio
import json
import pathlib
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

import cognee
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.data.methods import create_authorized_dataset
from cognee.modules.users.api_key import hash_api_key as hashing
from cognee.modules.users.capabilities.methods import grant_capability
from cognee.modules.users.methods import get_user
from cognee.modules.users.models import AccessRequest, TeamJoinRequest
from cognee.modules.users.roles.methods import add_user_to_role, create_role
from cognee.modules.users.team_access.mcp_tools import MCP_TOOLS
from cognee.modules.users.tenants.methods import add_user_to_tenant
from cognee.tests.unit.modules.users.test_api_keys import _create, _with_key
from cognee.tests.unit.modules.users.test_team_access import (
    MCP,
    _as,
    _limit,
    _make_team,
    _person,
    app_auth_dependency,
)

_SYSTEM_ROOT = str(
    pathlib.Path(__file__).resolve().parents[3] / ".cognee_system" / "test_managing_routes"
)
_ROUTES = pathlib.Path(__file__).resolve().parents[3] / "journeys" / "api_routes_snapshot.json"
P = "/api/v1/permissions"
READ = {"permission_name": "read"}

# Route -> the request that does it to a prepared team ``t`` (see ``_prepare``) for ``who``.
MANAGING = {
    f"POST {P}/tenants": lambda t, who: {"params": {"tenant_name": f"new {uuid4()}"}},
    f"GET {P}/tenants/{{tenant_id}}/users": lambda t, who: {},
    # The address may not log in here, which is a 400 for whoever may add people.
    f"POST {P}/tenants/{{tenant_id}}/users": lambda t, who: {"json": {"email": "a@example.com"}},
    f"GET {P}/tenants/{{tenant_id}}/new-members": lambda t, who: {},
    # Nobody is named, which is a 400 for whoever may add people.
    f"POST {P}/tenants/{{tenant_id}}/new-members": lambda t, who: {"json": {"members": []}},
    f"POST {P}/users/{{user_id}}/tenants": lambda t, who: {
        "user_id": t.outsider,
        "params": {"tenant_id": str(t.id)},
    },
    f"GET {P}/tenants/{{tenant_id}}/users/{{user_id}}/datasets": lambda t, who: {},
    f"DELETE {P}/tenants/{{tenant_id}}/users/{{user_id}}": lambda t, who: {},
    f"PATCH {P}/tenants/{{tenant_id}}/users/{{user_id}}/access": lambda t, who: {
        "json": {"access": "read"}
    },
    f"PUT {P}/tenants/{{tenant_id}}/mcp": lambda t, who: {
        "json": {"enabled": True, "defaultScope": "write"}
    },
    f"GET {P}/tenants/{{tenant_id}}/llm": lambda t, who: {},
    f"PUT {P}/tenants/{{tenant_id}}/llm": lambda t, who: {
        "json": {"analysis": None, "answers": None}
    },
    f"POST {P}/roles": lambda t, who: {"params": {"role_name": f"role {uuid4()}"}},
    f"DELETE {P}/roles/{{role_id}}": lambda t, who: {},
    f"POST {P}/users/{{user_id}}/roles": lambda t, who: {"params": {"role_id": str(t.empty_role)}},
    f"DELETE {P}/users/{{user_id}}/roles": lambda t, who: {"params": {"role_id": str(t.role)}},
    f"GET {P}/tenants/{{tenant_id}}/roles/{{role_id}}/users": lambda t, who: {},
    f"GET {P}/tenants/{{tenant_id}}/roles/users/{{user_id}}": lambda t, who: {},
    f"GET {P}/tenants/{{tenant_id}}/agents": lambda t, who: {},
    f"GET {P}/tenants/{{tenant_id}}/history": lambda t, who: {},
    f"GET {P}/tenants/{{tenant_id}}/requests": lambda t, who: {},
    f"PUT {P}/tenants/{{tenant_id}}/requests": lambda t, who: {"json": {"accepts": True}},
    f"POST {P}/tenants/{{tenant_id}}/requests/{{request_id}}/accept": lambda t, who: {
        "json": {"access": "read"}
    },
    f"POST {P}/tenants/{{tenant_id}}/requests/{{request_id}}/reject": lambda t, who: {"json": {}},
    f"GET {P}/tenants/{{tenant_id}}/access-requests": lambda t, who: {},
    f"POST {P}/tenants/{{tenant_id}}/access-requests/{{request_id}}/accept": lambda t, who: {
        "request_id": t.access_request,
        "json": {"access": "write"},
    },
    f"POST {P}/tenants/{{tenant_id}}/access-requests/{{request_id}}/reject": lambda t, who: {
        "request_id": t.access_request,
        "json": {},
    },
    # Everybody asks about themselves; only a manager about somebody else.
    f"GET {P}/principals/{{principal_id}}/datasets": lambda t, who: {
        "principal_id": t.other,
        "params": {"tenant_id": str(t.id)},
    },
    # One's own dataset with everybody; with a role, and with a person: test_team_access.py.
    f"POST {P}/datasets/{{principal_id}}": lambda t, who: {
        "principal_id": t.id,
        "params": READ,
        "json": [str(t.datasets[who])],
    },
    f"POST {P}/capabilities/{{principal_id}}": lambda t, who: {
        "principal_id": t.other,
        "params": {"capability": "manage_users", "tenant_id": str(t.id)},
    },
    f"DELETE {P}/capabilities/{{principal_id}}": lambda t, who: {
        "principal_id": t.other,
        "params": {"capability": "manage_users", "tenant_id": str(t.id)},
    },
}
# Making and unmaking an admin.
OWNER_ONLY = {
    f"POST {P}/capabilities/{{principal_id}}",
    f"DELETE {P}/capabilities/{{principal_id}}",
}
# These name no team: they are about the one the caller works in, or a new one.
NAMES_NO_TEAM = {f"POST {P}/tenants", f"POST {P}/roles"}

# These do not manage a team: they read or change content, or are about the caller's own
# account, or the whole server's (its superuser asks for that itself, and its administrators
# about accounts: test_account_approval.py).
# Under /permissions, and yet not managing: what the caller sees or does for themselves.
# Who has a dataset is for whoever may share it, a plain member with a dataset of their own
# included, so it is not managing. Through MCP it asks for the admin scope all the same, and
# agents and system accounts are refused: test_dataset_shares.py.
# Who is in a team is for everybody in it, with the same limits: test_new_members.py.
# The messages of a team are for who manages it, in the web UI only: test_notifications.py.
# Ending a team share is allowed to the dataset's owner as well (test_team_access.py), and the
# list of roles leaves out those the caller is not in.
NOT_MANAGING = """\
GET /
GET /api/v1/permissions/datasets/{dataset_id}/grants
GET /api/v1/permissions/datasets/{dataset_id}/sharing
PUT /api/v1/permissions/datasets/{dataset_id}/sharing
GET /api/v1/permissions/tenants/{tenant_id}/members
GET /api/v1/permissions/tenants/{tenant_id}/my-access
POST /api/v1/permissions/tenants/{tenant_id}/my-access/requests
DELETE /api/v1/permissions/tenants/{tenant_id}/my-access/requests/{request_id}
POST /api/v1/permissions/tenants/{tenant_id}/my-access/requests/{request_id}/close
GET /api/v1/permissions/datasets/{dataset_id}/system-accounts
GET /api/v1/system-accounts
POST /api/v1/system-accounts
GET /api/v1/system-accounts/teams
DELETE /api/v1/system-accounts/{account_id}
PATCH /api/v1/system-accounts/{account_id}
POST /api/v1/system-accounts/{account_id}/keys
DELETE /api/v1/system-accounts/{account_id}/keys/{key_id}
GET /api/v1/auth/options
PUT /api/v1/auth/password
POST /api/v1/auth/password-link
PUT /api/v1/auth/password-link
POST /api/v1/auth/password-link/read
POST /api/v1/auth/sign-up
POST /api/v1/auth/sign-up/again
POST /api/v1/auth/sign-up/confirm
GET /api/v1/mail
PUT /api/v1/mail
POST /api/v1/mail/test
GET /api/v1/contact
PUT /api/v1/contact
GET /api/v1/news
GET /api/v1/notifications
PUT /api/v1/notifications/events/{event}
POST /api/v1/notifications/failures/{failure_id}/retry
POST /api/v1/notifications/read
POST /api/v1/notifications/test
POST /api/v1/notifications/tools
PUT /api/v1/notifications/ways
DELETE /api/v1/notifications/ways/{way_id}
GET /api/v1/backups
POST /api/v1/backups
PUT /api/v1/backups/settings
GET /api/v1/records/audit
GET /api/v1/records/log
GET /api/v1/records/keeping
PUT /api/v1/records/keeping
POST /api/v1/records/keeping/check
GET /api/v1/login-settings
PUT /api/v1/login-settings/allowed
PUT /api/v1/login-settings/sign-up
PUT /api/v1/login-settings/providers/{provider}
DELETE /api/v1/login-settings/providers/{provider}
POST /api/v1/login-settings/providers/{provider}/check
GET /api/v1/account
POST /api/v1/account/request
GET /api/v1/account/team-requests
POST /api/v1/account/team-requests
DELETE /api/v1/account/team-requests/{request_id}
GET /api/v1/account/teams
GET /api/v1/accounts
GET /api/v1/accounts/history
DELETE /api/v1/accounts/{user_id}/administrator
PUT /api/v1/accounts/{user_id}/administrator
POST /api/v1/accounts/{user_id}/approve
POST /api/v1/accounts/{user_id}/block
POST /api/v1/accounts/{user_id}/reject
GET /api/v1/activity/agents
GET /api/v1/activity/calls
POST /api/v1/activity/calls
GET /api/v1/activity/export/{dataset_id}
GET /api/v1/activity/pipeline-runs
GET /api/v1/activity/spans
GET /api/v1/activity/users
POST /api/v1/add
GET /api/v1/agents/connections
GET /api/v1/agents/connections/me
GET /api/v1/agents/connections/{agent_id}
POST /api/v1/agents/create
GET /api/v1/agents/list
POST /api/v1/agents/register
POST /api/v1/agents/unregister
DELETE /api/v1/agents/{agent_id}
GET /api/v1/agents/{agent_id}
GET /api/v1/auth/api-keys
POST /api/v1/auth/api-keys
DELETE /api/v1/auth/api-keys/{api_key_id}
POST /api/v1/auth/forgot-password
POST /api/v1/auth/login
POST /api/v1/auth/logout
GET /api/v1/auth/mcp-login
POST /api/v1/auth/mcp-token
GET /api/v1/auth/me
GET /api/v1/auth/provider-callback
GET /api/v1/auth/provider-login
GET /api/v1/auth/providers
POST /api/v1/auth/refresh
POST /api/v1/auth/register
POST /api/v1/auth/request-verify-token
POST /api/v1/auth/reset-password
POST /api/v1/auth/verify
POST /api/v1/checks/connection
POST /api/v1/cognify
GET /api/v1/connections
POST /api/v1/connections/keys
GET /api/v1/connections/everybody
DELETE /api/v1/connections/everybody/{connection_id}
POST /api/v1/connections/requests/{request_id}/key
DELETE /api/v1/connections/requests/{request_id}
POST /api/v1/connections/requests/{request_id}/approve
POST /api/v1/connections/requests/{request_id}/reject
PUT /api/v1/connections/methods/{method}
POST /api/v1/connections/consent
POST /api/v1/connections/consent/allow
POST /api/v1/connections/consent/refuse
PATCH /api/v1/connections/{connection_id}
DELETE /api/v1/connections/{connection_id}
GET /api/v1/configuration/get_user_configuration/
GET /api/v1/configuration/get_user_configuration/{config_id}
POST /api/v1/configuration/store_user_configuration
GET /api/v1/conflicts
POST /api/v1/conflicts/{conflict_id}/resolve
DELETE /api/v1/datasets
GET /api/v1/datasets
POST /api/v1/datasets
GET /api/v1/datasets/graph-summary
GET /api/v1/datasets/overview
GET /api/v1/datasets/status
GET /api/v1/datasets/status/memory
GET /api/v1/datasets/status/progress
DELETE /api/v1/datasets/{dataset_id}
GET /api/v1/datasets/{dataset_id}/code
GET /api/v1/datasets/{dataset_id}/contents
GET /api/v1/datasets/{dataset_id}/data
GET /api/v1/datasets/{dataset_id}/data/count
DELETE /api/v1/datasets/{dataset_id}/data/{data_id}
GET /api/v1/datasets/{dataset_id}/data/{data_id}/raw
GET /api/v1/datasets/{dataset_id}/documents
GET /api/v1/datasets/{dataset_id}/documents/{data_id}
GET /api/v1/datasets/{dataset_id}/documents/{data_id}/file
GET /api/v1/datasets/{dataset_id}/graph
POST /api/v1/datasets/{dataset_id}/lessons
POST /api/v1/datasets/{dataset_id}/lessons/use
GET /api/v1/datasets/{dataset_id}/processing-status
GET /api/v1/datasets/{dataset_id}/questions
GET /api/v1/datasets/{dataset_id}/schema
PATCH /api/v1/datasets/{dataset_id}/schema
PUT /api/v1/datasets/{dataset_id}/schema
POST /api/v1/datasets/{dataset_id}/sparql
GET /api/v1/datasets/{dataset_id}/things
GET /api/v1/datasets/{dataset_id}/things/all
GET /api/v1/datasets/{dataset_id}/things/find
GET /api/v1/datasets/{dataset_id}/things/{thing_id}
GET /api/v1/datasets/{dataset_id}/things/{thing_id}/paths
DELETE /api/v1/delete
POST /api/v1/enola/call
POST /api/v1/enola/refresh
POST /api/v1/enola/refresh/status
POST /api/v1/forget
POST /api/v1/improve
GET /api/v1/integrations/mcp/cards
POST /api/v1/integrations/mcp/cards/{source_id}/account
PUT /api/v1/integrations/mcp/cards/{source_id}/account
DELETE /api/v1/integrations/mcp/cards/{source_id}/account
GET /api/v1/integrations/mcp/images/{image_id}
GET /api/v1/integrations/mcp/sources
POST /api/v1/integrations/mcp/sources/check
PUT /api/v1/integrations/mcp/sources/{source_id}
DELETE /api/v1/integrations/mcp/sources/{source_id}
POST /api/v1/integrations/mcp/sources/{source_id}/call
PUT /api/v1/integrations/mcp/sources/{source_id}/on
DELETE /api/v1/integrations/mcp/sources/{source_id}/pending
GET /api/v1/integrations/mcp/sources/{source_id}/tools
POST /api/v1/integrations/mcp/sources/{source_id}/try
GET /api/v1/integrations/mcp/tools
POST /api/v1/integrations/mcp/tools/read
POST /api/v1/integrations/mcp/tools/write
DELETE /api/v1/integrations/plugins/{plugin_key}
GET /api/v1/integrations/plugins/{plugin_key}/keys
DELETE /api/v1/integrations/plugins/{plugin_key}/keys/{key_id}
POST /api/v1/integrations/plugins/{plugin_key}/provision
GET /api/v1/integrations/sources
GET /api/v1/integrations/sources/services/{service}/app
PUT /api/v1/integrations/sources/services/{service}/app
DELETE /api/v1/integrations/sources/services/{service}/app
PUT /api/v1/integrations/sources/services/{service}/hidden
POST /api/v1/integrations/sources/services/{service}/requests
DELETE /api/v1/integrations/sources/requests/{request_id}
POST /api/v1/integrations/sources/requests/{request_id}/reject
GET /api/v1/integrations/sources/slack
PUT /api/v1/integrations/sources/usual
POST /api/v1/integrations/sources/wishes
DELETE /api/v1/integrations/sources/wishes/{wish_id}
PUT /api/v1/integrations/sources/{source_id}/schedule
GET /api/v1/integrations/status
DELETE /api/v1/integrations/sync/policy
GET /api/v1/integrations/sync/policy
PUT /api/v1/integrations/sync/policy
POST /api/v1/integrations/sync/policy/pause
POST /api/v1/integrations/sync/policy/resume
POST /api/v1/integrations/{provider}/authorize
DELETE /api/v1/integrations/{provider}/connection
GET /api/v1/integrations/{provider}/connection
GET /api/v1/integrations/{provider}/connections
GET /api/v1/integrations/{provider}/folders
PUT /api/v1/integrations/{provider}/folders
GET /api/v1/integrations/{provider}/labels
PUT /api/v1/integrations/{provider}/labels
GET /api/v1/integrations/{provider}/resources
PUT /api/v1/integrations/{provider}/resources
POST /api/v1/integrations/{provider}/sync
DELETE /api/v1/integrations/{provider}/sync/policy
GET /api/v1/integrations/{provider}/sync/policy
PUT /api/v1/integrations/{provider}/sync/policy
POST /api/v1/integrations/{provider}/sync/policy/pause
POST /api/v1/integrations/{provider}/sync/policy/resume
GET /api/v1/integrations/{provider}/sync/progress
POST /api/v1/llm/custom-prompt
POST /api/v1/llm/infer-schema
POST /api/v1/memify
GET /api/v1/ontologies
POST /api/v1/ontologies
DELETE /api/v1/ontologies/{ontology_key}
GET /api/v1/ontologies/{ontology_key}/export
DELETE /api/v1/permissions/datasets/{principal_id}
GET /api/v1/permissions/mcp
GET /api/v1/permissions/tenants/me
POST /api/v1/permissions/tenants/select
GET /api/v1/permissions/tenants/{tenant_id}/capabilities/me
GET /api/v1/permissions/tenants/{tenant_id}/roles
GET /api/v1/proposals/{proposal_id}
POST /api/v1/provenance/anchor
GET /api/v1/provenance/anchors/verify
GET /api/v1/provenance/entry/{entity_id}
GET /api/v1/provenance/export
GET /api/v1/provenance/history/{entity_id}
GET /api/v1/provenance/statistics
GET /api/v1/provenance/status
GET /api/v1/provenance/verify
GET /api/v1/recall
POST /api/v1/recall
POST /api/v1/remember
POST /api/v1/remember/entry
POST /api/v1/responses/
GET /api/v1/schema/inventory
GET /api/v1/schema/provenance
GET /api/v1/schema/provenance/json
GET /api/v1/search
POST /api/v1/search
DELETE /api/v1/search/history
GET /api/v1/conversations
GET /api/v1/conversations/usage
PUT /api/v1/conversations/usage/price
POST /api/v1/conversations/ask
DELETE /api/v1/conversations/{conversation_id}
GET /api/v1/conversations/{conversation_id}
POST /api/v1/conversations/writes/{write_id}/decide
GET /api/v1/sessions
GET /api/v1/sessions/cost-by-model
GET /api/v1/sessions/cost-by-user-agent
GET /api/v1/sessions/stats
GET /api/v1/sessions/with-agent-info
DELETE /api/v1/sessions/{session_id}
GET /api/v1/sessions/{session_id}
GET /api/v1/settings
POST /api/v1/settings
POST /api/v1/skills
GET /api/v1/skills/
DELETE /api/v1/skills/{skill_id}
GET /api/v1/skills/{skill_id}
GET /api/v1/slack/channels
PUT /api/v1/slack/channels
GET /api/v1/slack/settings
PUT /api/v1/slack/settings
POST /api/v1/sync
GET /api/v1/sync/status
PATCH /api/v1/update
POST /api/v1/users/get-user-id
GET /api/v1/users/me
PATCH /api/v1/users/me
DELETE /api/v1/users/{id}
GET /api/v1/users/{id}
PATCH /api/v1/users/{id}
GET /api/v1/validate
GET /api/v1/visualize
GET /api/v1/visualize/brains
GET /api/v1/visualize/brains-summary
GET /api/v1/visualize/json
GET /api/v1/visualize/live-events
POST /api/v1/visualize/multi
GET /api/v1/visualize/semantic
GET /health
GET /health/detailed
GET /omp/info
POST /omp/lookup
"""


def _split(route: str) -> tuple[str, str]:
    method, path = route.split(" ", 1)
    return method, path


async def _prepare() -> SimpleNamespace:
    team = await _make_team()
    other = await _person()
    await add_user_to_tenant(other.id, team.id, team.owner.id)
    role = await create_role(f"group {uuid4()}", team.owner.id)
    await add_user_to_role(other.id, role, team.owner.id)
    outsider = await _person()
    async with get_relational_engine().get_async_session() as session:
        request = TeamJoinRequest(user_id=outsider.id, tenant_id=team.id)
        asked = AccessRequest(user_id=other.id, tenant_id=team.id, kind="access", access="write")
        session.add_all([request, asked])
        await session.commit()
        request_id, access_request_id = request.id, asked.id
    datasets = {}
    for who in ("owner", "admin", "member"):
        dataset = await create_authorized_dataset(f"of-{who}", getattr(team, who))
        datasets[who] = dataset.id
    return SimpleNamespace(
        **vars(team),
        team=team,
        other=other.id,
        role=role,
        empty_role=await create_role(f"group {uuid4()}", team.owner.id),
        outsider=outsider.id,
        request=request_id,
        access_request=access_request_id,
        datasets=datasets,
    )


def _status(send, prepared, route: str, who: str) -> int:
    """Call ``route`` as a request of ``send(method, path, **kwargs)``."""
    request = {
        "tenant_id": prepared.id,
        "user_id": prepared.other,
        "role_id": prepared.role,
        "request_id": prepared.request,
        **MANAGING[route](prepared, who),
    }
    kwargs = {key: request.pop(key) for key in ("params", "json") if key in request}
    method, path = _split(route)
    response = send(method, path.format(**request), **kwargs)
    assert response.status_code < 500, (route, response.text)
    return response.status_code


def _signed_in(client, person, headers=None):
    def send(method, path, **kwargs):
        return _as(client, person).request(method, path, headers=headers, **kwargs)

    return send


def _refused(send, prepared, who) -> dict[str, int]:
    statuses = {route: _status(send, prepared, route, who) for route in MANAGING}
    return {route: status for route, status in statuses.items() if status != 403}


@pytest.fixture(autouse=True, scope="module")
def _isolated_db():
    from cognee.infrastructure.databases.relational import get_relational_engine
    from cognee.infrastructure.databases.relational.create_relational_engine import (
        create_relational_engine,
    )

    cognee.config.system_root_directory(_SYSTEM_ROOT)
    create_relational_engine.cache_clear()

    async def _create_database():
        await get_relational_engine().delete_database()
        await get_relational_engine().create_database()

    asyncio.run(_create_database())
    create_relational_engine.cache_clear()


@pytest.fixture
def client():
    from cognee.api.client import app

    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client
    app.dependency_overrides.pop(app_auth_dependency(), None)


@pytest.fixture
def prepared(client):
    return client.portal.call(_prepare)


def test_the_snapshot_has_every_route(client):
    """The journey that writes it needs a language model, and seldom runs."""
    paths = client.get("/openapi.json").json()["paths"]
    served = {f"{method.upper()} {path}" for path, methods in paths.items() for method in methods}
    assert served == set(json.loads(_ROUTES.read_text()))


def test_every_route_is_classified():
    routes = set(json.loads(_ROUTES.read_text()))
    not_managing = set(NOT_MANAGING.splitlines())
    assert not MANAGING.keys() & not_managing
    assert routes - MANAGING.keys() - not_managing == set(), "Does it manage a team? Add it above."
    assert (MANAGING.keys() | not_managing) - routes == set(), "These routes are gone."


def test_the_mcp_tools_that_manage_need_the_admin_scope():
    """The whole list is compared with the MCP server's in cognee-mcp/tests/test_team_tools.py."""
    assert {tool for tool, level in MCP_TOOLS.items() if level == "admin"} == {
        "list_team_members",
        "add_team_member",
        "remove_team_member",
        "share_dataset",
        "list_join_requests",
        "approve_join_request",
        "reject_join_request",
        "list_access_requests",
        "approve_access_request",
        "reject_access_request",
        "list_account_requests",
        "approve_account",
        "reject_account",
        "list_system_accounts",
        "create_system_account",
        "issue_system_account_key",
        "revoke_system_account_key",
    }


@pytest.mark.parametrize("access", ["read", "write"])
@pytest.mark.parametrize("headers", [None, MCP], ids=["web", "mcp"])
def test_a_member_is_refused_everywhere(client, prepared, access, headers):
    _limit(client, prepared.team, prepared.owner, prepared.member, access=access)
    assert _refused(_signed_in(client, prepared.member, headers), prepared, "member") == {}


@pytest.mark.parametrize("who", ["admin", "owner"])
def test_mcp_without_the_admin_scope_is_refused_everywhere(client, prepared, who):
    """The scope nobody set, which is reading and writing."""
    assert _refused(_signed_in(client, getattr(prepared, who), MCP), prepared, who) == {}


@pytest.mark.parametrize("who", ["admin", "owner"])
def test_the_keys_of_people_and_of_agents(client, monkeypatch, who):
    """A person's key does what the person does; an agent's never manages."""
    monkeypatch.setattr(hashing, "HASH_API_KEY", True)
    prepared = client.portal.call(_prepare)
    person = getattr(prepared, who)
    key = _create(client, person)["key"]
    agent_key = _as(client, person).post("/api/v1/agents/create?name=helper").json()["agentApiKey"]

    assert _refused(_with_key(client, agent_key), prepared, who) == {}
    members = f"{P}/tenants/{prepared.id}/users"
    assert _with_key(client, key)("GET", members).status_code == 200
    plain = _create(client, prepared.member)["key"]
    assert _refused(_with_key(client, plain), prepared, "member") == {}


@pytest.mark.parametrize("creator", ["admin", "owner"])
def test_an_agent_is_refused_even_with_a_capability_of_its_own(client, prepared, creator):
    async def _agent():
        agent = await _person(getattr(prepared, creator).id)
        await add_user_to_tenant(agent.id, prepared.id, prepared.owner.id, True)
        await grant_capability(agent.id, prepared.id, ["manage_users", "grant_capabilities"])
        return await get_user(agent.id)

    agent = client.portal.call(_agent)
    assert _refused(_signed_in(client, agent), prepared, creator) == {}


@pytest.mark.parametrize("way", ["web", "mcp"])
@pytest.mark.parametrize("who", ["admin", "owner"])
def test_the_admin_level_opens_them(client, who, way):
    allowed = set()
    for route in MANAGING:
        # A team for each, since most of them change it.
        prepared = client.portal.call(_prepare)
        person = getattr(prepared, who)
        if way == "mcp":
            limited = _limit(client, prepared.team, prepared.owner, person, mcp_scope="admin")
            assert limited.status_code == 200
        send = _signed_in(client, person, MCP if way == "mcp" else None)
        if _status(send, prepared, route, who) != 403:
            allowed.add(route)
    assert allowed == MANAGING.keys() - (set() if who == "owner" else OWNER_ONLY)


@pytest.mark.parametrize("way", ["web", "key", "mcp"])
@pytest.mark.parametrize("who", ["admin", "owner"])
@pytest.mark.parametrize("in_other", ["outsider", "member"])
def test_managing_one_team_opens_no_other(client, monkeypatch, in_other, who, way):
    """Whoever manages a team and works in it, as a stranger to the other or a member of it."""
    monkeypatch.setattr(hashing, "HASH_API_KEY", True)
    own, other = client.portal.call(_prepare), client.portal.call(_prepare)
    person = getattr(own, who)
    if in_other == "member":
        client.portal.call(add_user_to_tenant, person.id, other.id, other.owner.id)
    if way == "key":
        send = _with_key(client, _create(client, person)["key"])
    else:
        assert _limit(client, own.team, own.owner, person, mcp_scope="admin").status_code == 200
        send = _signed_in(client, person, MCP if way == "mcp" else None)

    statuses = {
        route: _status(send, other, route, who) for route in MANAGING.keys() - NAMES_NO_TEAM
    }
    assert {route: status for route, status in statuses.items() if status != 403} == {}
