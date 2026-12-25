"""A person's API keys: created, listed, used and revoked, stored as they are or hashed.

Real rows in a real database, and the real app. A person is signed in by replacing the
credential check; a request with a key goes through the real one.
"""

import asyncio
import pathlib
import threading
from unittest.mock import patch
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

import cognee
from cognee.infrastructure.background_tasks import wait_for_background_tasks
from cognee.modules.users.api_key import hash_api_key as hashing
from cognee.tests.unit.modules.users.test_team_access import (
    _as,
    _limit,
    _make_team,
    _person,
    app_auth_dependency,
)

_SYSTEM_ROOT = str(pathlib.Path(__file__).resolve().parents[3] / ".cognee_system" / "test_api_keys")
KEYS = "/api/v1/auth/api-keys"
PLUGIN = "/api/v1/integrations/plugins/claude-code"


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


@pytest.fixture(params=[False, True], ids=["stored as is", "hashed"])
def hashed(request, monkeypatch):
    monkeypatch.setattr(hashing, "HASH_API_KEY", request.param)
    return request.param


@pytest.fixture
def client():
    from cognee.api.client import app

    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client
    app.dependency_overrides.pop(app_auth_dependency(), None)


@pytest.fixture
def person(client):
    return client.portal.call(_person)


def _with_key(client, key):
    """Send requests with ``key`` and nothing else to sign in."""
    client.app.dependency_overrides.pop(app_auth_dependency(), None)
    client.cookies.clear()
    return lambda method, path, **kwargs: client.request(
        method, path, headers={"X-Api-Key": key}, **kwargs
    )


def _create(client, person, name="laptop"):
    response = _as(client, person).post(KEYS, json={"name": name})
    assert response.status_code == 200, response.text
    return response.json()


def test_a_key_works_until_it_is_revoked(client, person, hashed):
    created = _create(client, person)

    me = _with_key(client, created["key"])("GET", "/api/v1/users/me")
    assert me.status_code == 200, me.text
    assert me.json()["id"] == str(person.id)

    assert _as(client, person).delete(f"{KEYS}/{created['id']}").status_code == 200
    assert _as(client, person).get(KEYS).json() == []
    assert _with_key(client, created["key"])("GET", "/api/v1/users/me").status_code == 401


def test_the_list_identifies_a_key_without_giving_it_out(client, person, hashed):
    created = _create(client, person)

    response = _as(client, person).get(KEYS)

    assert created["key"] not in response.text
    [listed] = response.json()
    assert "key" not in listed
    assert listed["id"] == created["id"]
    assert listed["name"] == "laptop"
    assert listed["kind"] == "personal"
    assert listed["label"] == created["key"][:8] + "****"
    assert listed["createdAt"]


def test_the_api_schema_documents_the_list_without_the_key(client):
    schema = client.app.openapi()
    listed = schema["components"]["schemas"]["ApiKeyDTO"]["properties"]

    assert schema["paths"][KEYS]["get"]["responses"]["200"]["content"]["application/json"][
        "schema"
    ]["items"] == {"$ref": "#/components/schemas/ApiKeyDTO"}
    assert set(listed) == {
        "id", "name", "label", "kind", "agentName", "createdAt", "lastUsedAt"
    }  # fmt: skip


def test_the_list_marks_the_keys_of_plugins_and_agents(client, person, hashed):
    _create(client, person)
    plugin_key = _as(client, person).post(f"{PLUGIN}/provision").json()["apiKey"]
    agent_key = client.post("/api/v1/agents/create?name=Night+Shift").json()["agentApiKey"]
    assert plugin_key and agent_key

    response = client.get(KEYS)

    assert plugin_key not in response.text and agent_key not in response.text
    listed = {key["kind"]: key for key in response.json()}
    assert listed["personal"]["agentName"] is None
    assert listed["plugin"]["agentName"] == "claude-code"
    assert listed["agent"]["agentName"] == "night-shift"

    # Each is revoked here as well, and the others go on working.
    assert client.delete(f"{KEYS}/{listed['agent']['id']}").status_code == 200
    assert _with_key(client, agent_key)("GET", "/api/v1/users/me").status_code == 401
    assert _with_key(client, plugin_key)("GET", "/api/v1/users/me").status_code == 200


def test_an_agent_sees_and_revokes_only_its_own_keys(client, person):
    own = _create(client, person)
    plugin_key = _as(client, person).post(f"{PLUGIN}/provision").json()["apiKey"]
    as_plugin = _with_key(client, plugin_key)

    assert own["id"] not in [key["id"] for key in as_plugin("GET", KEYS).json()]
    assert as_plugin("DELETE", f"{KEYS}/{own['id']}").status_code == 404


def test_revoking_a_key_that_is_gone_is_a_404(client, person):
    created = _create(client, person)
    assert _as(client, person).delete(f"{KEYS}/{created['id']}").status_code == 200

    response = client.delete(f"{KEYS}/{created['id']}")

    assert response.status_code == 404
    assert response.json()["detail"] == "API key not found"


def test_the_key_of_somebody_else_is_a_404_and_stays(client, person):
    created = _create(client, person)
    other = client.portal.call(_person)

    assert _as(client, other).get(KEYS).json() == []
    assert client.delete(f"{KEYS}/{created['id']}").status_code == 404
    assert _with_key(client, created["key"])("GET", "/api/v1/users/me").status_code == 200


def test_a_key_has_no_more_rights_than_its_owner(client, hashed):
    """Someone who may only read cannot write with their key, nor with that of their agent."""
    team = client.portal.call(_make_team)
    personal = _create(client, team.member)["key"]
    plugin = _as(client, team.member).post(f"{PLUGIN}/provision").json()["apiKey"]
    write = ("POST", "/api/v1/datasets")
    delete = ("DELETE", f"/api/v1/datasets/{team.own.id}")

    assert _with_key(client, personal)(*write, json={"name": "before"}).status_code == 200

    assert _limit(client, team, team.owner, team.member, access="read").status_code == 200
    late = _create(client, team.member, "made while limited")["key"]

    for key in (personal, plugin, late):
        request = _with_key(client, key)
        assert request("GET", "/api/v1/datasets").status_code == 200
        for method, path in (write, delete):
            body = {"json": {"name": "after"}} if method == "POST" else {}
            response = request(method, path, **body)
            assert response.status_code == 403, (method, response.text)
            assert "read only" in response.json()["detail"]
        # Nor can it lift the limit, or act for the owner.
        limits = f"/api/v1/permissions/tenants/{team.id}/users/{team.member.id}/access"
        assert request("PATCH", limits, json={"access": "write"}).status_code == 403


@pytest.mark.asyncio
@pytest.mark.parametrize("action", ["use", "create"])
async def test_hashing_a_key_does_not_hold_up_other_requests(action):
    """The hash takes a while on purpose. Another request is answered before it is done."""
    from cognee.api.client import app

    person = await _person()
    if action == "create":
        app.dependency_overrides[app_auth_dependency()] = lambda: person
    started, answered = threading.Event(), threading.Event()
    waited = []

    def slow_hash(key):
        started.set()
        waited.append(answered.wait(timeout=10))
        return key

    module = "get_user_manager" if action == "use" else "api_key.create_api_key"
    transport = httpx.ASGITransport(app=app)
    try:
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            with patch(f"cognee.modules.users.{module}.prepare_api_key", side_effect=slow_hash):
                hashing_request = asyncio.create_task(
                    client.get("/api/v1/users/me", headers={"X-Api-Key": "wrong"})
                    if action == "use"
                    else client.post(KEYS, json={"name": "laptop"})
                )
                assert await asyncio.to_thread(started.wait, 10)
                assert (await client.get("/")).status_code == 200
                answered.set()
                response = await hashing_request
        # The call log writes its rows after the answers.
        assert await wait_for_background_tasks(timeout=5)
    finally:
        app.dependency_overrides.pop(app_auth_dependency(), None)

    assert response.status_code == (401 if action == "use" else 200)
    assert waited == [True]
