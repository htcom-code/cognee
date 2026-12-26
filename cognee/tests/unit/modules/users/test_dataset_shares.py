"""Who has a dataset personally, and taking it back.

The contract: whoever may share a dataset sees each person, agent and system account it was
given to and ends that at once, for that one only; the owner keeps every right whoever asks;
and the addresses reach no agent, no system account, and no AI tool without the admin scope.
"""

from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest

from cognee.modules.data.methods import create_authorized_dataset
from cognee.modules.users.api_key import hash_api_key as hashing
from cognee.modules.users.methods import get_user
from cognee.modules.users.permissions.methods import (
    authorized_give_permission_on_datasets,
    get_dataset_grants,
)
from cognee.modules.users.roles.methods import add_user_to_role, create_role
from cognee.modules.users.system_accounts.mcp_server import SECRET_HEADER
from cognee.modules.users.team_access import set_member_access
from cognee.modules.users.tenants.methods import add_user_to_tenant, select_tenant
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

PERMISSIONS = "/api/v1/permissions"
ALL = ("read", "write", "delete", "share")
SECRET = "the shared secret"
FROM_MCP = {**MCP, SECRET_HEADER: SECRET}


@pytest.fixture(autouse=True, scope="module")
def _isolated_db():
    _use_database("test_dataset_shares")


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
def shared(client):
    """A dataset of the owner's: one person and a system account read it, another has every right."""
    world = client.portal.call(_world)
    account = _system_account(client, world)

    async def _share():
        dataset = await create_authorized_dataset(f"notes {uuid4()}", world.owner)
        await _give(world.owner, world.admin.id, dataset.id, "read")
        await _give(world.owner, account["id"], dataset.id, "read")
        await _give(world.owner, world.member.id, dataset.id, *ALL)
        return dataset.id

    dataset_id = client.portal.call(_share)
    return SimpleNamespace(
        world=world, account=account, reader=world.admin, sharer=world.member, id=dataset_id
    )


async def _give(giver, principal_id, dataset_id, *permissions):
    for permission in permissions:
        await authorized_give_permission_on_datasets(
            UUID(str(principal_id)), [dataset_id], permission, giver.id
        )


def _key_of(client, person) -> str:
    return _as(client, person)("POST", "/api/v1/auth/api-keys", json={"name": "x"}).json()["key"]


def _agent_key_of(client, person) -> str:
    return _as(client, person)("POST", "/api/v1/agents/create?name=helper").json()["agentApiKey"]


def _end(send, principal_id, dataset_id, permissions=ALL):
    return [
        send(
            "DELETE",
            f"{PERMISSIONS}/datasets/{principal_id}?permission_name={permission}",
            json=[str(dataset_id)],
        ).status_code
        for permission in permissions
    ]


def _listed(client, shared, person=None) -> dict[str, dict]:
    path = f"{PERMISSIONS}/datasets/{shared.id}/grants"
    answer = _as(client, person or shared.world.owner)("GET", path)
    assert answer.status_code == 200, answer.text
    return {grant["id"]: grant for grant in answer.json()}


def _stored(client, shared):
    return client.portal.call(get_dataset_grants, shared.id).grants


def test_everybody_with_a_grant_is_listed_the_owner_first(client, shared):
    world = shared.world
    for person in (world.owner, shared.sharer):
        listed = _listed(client, shared, person)
        assert next(iter(listed)) == str(world.owner.id)
        assert {id_: (g["name"], g["kind"], g["is_owner"]) for id_, g in listed.items()} == {
            str(world.owner.id): (world.owner.email, "person", True),
            str(shared.reader.id): (shared.reader.email, "person", False),
            str(shared.sharer.id): (shared.sharer.email, "person", False),
            shared.account["id"]: (shared.account["name"], "system", False),
        }
        assert sorted(listed[str(shared.sharer.id)]["permissions"]) == sorted(ALL)
        assert listed[str(shared.reader.id)]["permissions"] == ["read"]
        assert {tuple(grant["still_through"]) for grant in listed.values()} == {()}


def test_it_says_what_else_lets_them_read(client, shared):
    world, agent_key = shared.world, _agent_key_of(client, shared.reader)
    agent_id = _with_key(client, agent_key)("GET", "/api/v1/users/me").json()["id"]

    async def _more():
        role = await create_role(f"group {uuid4()}", world.owner.id)
        await add_user_to_role(shared.sharer.id, role, world.owner.id)
        for principal_id in (role, agent_id):
            await _give(world.owner, principal_id, shared.id, "read")

    client.portal.call(_more)
    listed = _listed(client, shared)
    assert listed[str(shared.sharer.id)]["still_through"] == ["role"]
    assert listed[str(shared.reader.id)]["still_through"] == ["agent"]
    assert (listed[agent_id]["kind"], listed[agent_id]["name"]) == ("agent", "helper")

    client.portal.call(_give, world.owner, world.team_id, shared.id, "read")
    listed = _listed(client, shared)
    assert listed[str(shared.sharer.id)]["still_through"] == ["team", "role"]
    assert listed[shared.account["id"]]["still_through"] == ["team"]


def test_the_list_is_for_people_who_may_share_it(client, shared):
    world, path = shared.world, f"{PERMISSIONS}/datasets/{shared.id}/grants"
    assert _as(client, shared.reader)("GET", path).status_code == 403
    assert _with_key(client, _key_of(client, shared.sharer))("GET", path).status_code == 200

    # An agent and a system account not even with the share right.
    agent_key = _agent_key_of(client, shared.sharer)
    agent_id = _with_key(client, agent_key)("GET", "/api/v1/users/me").json()["id"]
    for principal_id in (agent_id, shared.account["id"]):
        client.portal.call(_give, world.owner, principal_id, shared.id, *ALL)
    for key, headers in (
        (agent_key, None),
        (agent_key, FROM_MCP),
        (shared.account["key"], FROM_MCP),
    ):
        refused = _with_key(client, key, headers)("GET", path)
        assert refused.status_code == 403
        assert "Only a person" in refused.text


def test_through_mcp_the_list_needs_the_admin_scope(client, shared):
    world, path = shared.world, f"{PERMISSIONS}/datasets/{shared.id}/grants"
    # Somebody who may share it and does not manage the team, and its owner without the scope.
    for person in (shared.sharer, world.owner):
        key = _key_of(client, person)
        assert _with_key(client, key, FROM_MCP)("GET", path).status_code == 403
        assert _with_key(client, key)("GET", path).status_code == 200
    client.portal.call(
        set_member_access, world.team_id, world.owner.id, world.owner.id, {"mcp_scope": "admin"}
    )
    key = _key_of(client, world.owner)
    assert _with_key(client, key, FROM_MCP)("GET", path).status_code == 200


def test_ending_a_share_holds_at_the_next_request_and_touches_nobody_else(client, shared):
    world, content = shared.world, f"/api/v1/datasets/{shared.id}/data"
    key = _key_of(client, shared.reader)
    # Each stays connected as it is: nothing signs in again after the share ends.
    ways = {
        str(shared.reader.id): [
            lambda: _as(client, shared.reader)("GET", content),
            lambda: _with_key(client, key)("GET", content),
            lambda: _with_key(client, key, FROM_MCP)("GET", content),
        ],
        shared.account["id"]: [
            lambda: _with_key(client, shared.account["key"], FROM_MCP)("GET", content)
        ],
    }
    assert {ask().status_code for asks in ways.values() for ask in asks} == {200}

    for principal_id, asks in ways.items():
        before = _stored(client, shared)
        others = {id_: g for id_, g in _listed(client, shared).items() if id_ != principal_id}
        # By somebody who may share it, not only by its owner.
        assert _end(_as(client, shared.sharer), principal_id, shared.id) == [200] * 4
        assert {ask().status_code for ask in asks} <= {403, 404}
        assert _listed(client, shared) == others
        assert _stored(client, shared) == [
            grant for grant in before if grant[0] != f"user:{principal_id}"
        ]
    assert _as(client, world.owner)("GET", content).status_code == 200


def test_nobody_takes_the_dataset_from_its_owner(client, shared):
    world = shared.world

    async def _prepare():
        await set_member_access(
            world.team_id, world.owner.id, world.owner.id, {"mcp_scope": "admin"}
        )
        # An administrator of the server who may share it, so that only this rule refuses them.
        await add_user_to_tenant(world.administrator.id, world.team_id, world.owner.id)
        await select_tenant(world.administrator.id, world.team_id)
        await _give(world.owner, world.administrator.id, shared.id, *ALL)
        return await get_user(world.administrator.id)

    administrator = client.portal.call(_prepare)
    before = _stored(client, shared)
    for person in (world.owner, shared.sharer, administrator):
        key = _key_of(client, person)
        for send in (
            _as(client, person),
            _with_key(client, key),
            _with_key(client, key, FROM_MCP),
        ):
            assert _end(send, world.owner.id, shared.id) == [400] * 4
    assert _stored(client, shared) == before


def test_of_several_datasets_none_is_taken_when_one_is_the_persons_own(client, shared):
    world = shared.world

    async def _own():
        own = await create_authorized_dataset(f"own {uuid4()}", shared.sharer)
        await _give(shared.sharer, world.owner.id, own.id, *ALL)
        return own.id

    own = client.portal.call(_own)
    before = _stored(client, shared)
    path = f"{PERMISSIONS}/datasets/{shared.sharer.id}?permission_name=read"
    for datasets in ([shared.id, own], [own, shared.id]):
        refused = _as(client, world.owner)("DELETE", path, json=[str(id_) for id_ in datasets])
        assert refused.status_code == 400
    assert _stored(client, shared) == before


def test_somebody_else_ends_their_own_share(client, shared):
    assert _end(_as(client, shared.sharer), shared.sharer.id, shared.id) == [200] * 4
    assert str(shared.sharer.id) not in _listed(client, shared)
