"""Who has a dataset personally, and taking it back.

The contract: whoever may share a dataset sees each person, agent and system account it was
given to and ends that at once, for that one only; the owner keeps every right whoever asks;
and the addresses reach no agent, no system account, and no AI tool without the admin scope.
"""

from datetime import datetime, timedelta, timezone
from functools import partial
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.data.methods import create_authorized_dataset
from cognee.modules.data.models import Data
from cognee.modules.pipelines.models import PipelineRun, PipelineRunStatus
from cognee.modules.pipelines.models.DataItemStatus import DataItemStatus
from cognee.modules.users.api_key import hash_api_key as hashing
from cognee.modules.users.methods import get_user
from cognee.modules.users.permissions.methods import (
    authorized_give_permission_on_datasets,
    get_dataset_grants,
)
from cognee.modules.users.roles.methods import add_user_to_role, create_role
from cognee.modules.users.system_accounts.mcp_server import SECRET_HEADER
from cognee.modules.users.team_access import set_member_access
from cognee.modules.users.tenants.methods import add_user_to_tenant, create_tenant, select_tenant
from cognee.shared.pipeline_names import COGNIFY_PIPELINE_NAME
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
        dataset = await create_authorized_dataset(f"notes-{uuid4()}", world.owner)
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
        own = await create_authorized_dataset(f"own-{uuid4()}", shared.sharer)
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


def _sharing(client, shared, person):
    answer = _as(client, person)("GET", f"{PERMISSIONS}/datasets/{shared.id}/sharing")
    assert answer.status_code == 200, answer.text
    return answer.json()


def _change(client, shared, person, *changes):
    return _as(client, person)(
        "PUT",
        f"{PERMISSIONS}/datasets/{shared.id}/sharing",
        json={
            "changes": [
                {"principalId": str(id_), "permissions": list(given)} for id_, given in changes
            ]
        },
    )


def test_a_member_who_may_share_it_can_pick_from_the_whole_team(client, shared):
    """Without managing the team, which the list of its members asks for."""
    world = shared.world
    agent_key = _agent_key_of(client, world.owner)
    agent_id = _with_key(client, agent_key)("GET", "/api/v1/users/me").json()["id"]

    async def _newcomer():
        await add_user_to_tenant(world.teamless.id, world.team_id, world.owner.id)
        await set_member_access(
            world.team_id, world.teamless.id, world.owner.id, {"access": "read"}
        )

    client.portal.call(_newcomer)
    sharing = _sharing(client, shared, shared.sharer)
    assert sharing["team"]["may_share"] is False
    assert sharing["team"]["member_count"] == 4
    assert sharing["team"]["permissions"] == []
    assert [grant["id"] for grant in sharing["grants"] if grant["is_you"]] == [
        str(shared.sharer.id)
    ]
    candidates = {account["id"]: account for account in sharing["candidates"]}
    assert set(candidates) == {str(world.teamless.id), agent_id}
    assert candidates[str(world.teamless.id)]["reads_only"] is True
    assert candidates[agent_id] == {
        "id": agent_id,
        "name": "helper",
        "kind": "agent",
        "created_by": world.owner.email,
        "reads_only": False,
    }
    assert _sharing(client, shared, world.owner)["team"]["may_share"] is True


def test_the_sharing_names_the_roles_that_reach_the_dataset_without_a_grant(client, shared):
    world = shared.world
    assert _sharing(client, shared, shared.sharer)["roles"] == []

    async def _through_a_role():
        role = await create_role(f"group {uuid4()}", world.owner.id)
        await add_user_to_tenant(world.teamless.id, world.team_id, world.owner.id)
        await add_user_to_role(world.teamless.id, role, world.owner.id)
        await _give(world.owner, role, shared.id, "read", "write")
        return role

    role = str(client.portal.call(_through_a_role))
    sharing = _sharing(client, shared, shared.sharer)
    assert [(one["id"], one["member_count"], one["permissions"]) for one in sharing["roles"]] == [
        (role, 1, ["read", "write"])
    ]
    assert str(world.teamless.id) not in {grant["id"] for grant in sharing["grants"]}

    # Whoever may share the dataset ends that too, also without managing the team.
    assert _change(client, shared, shared.sharer, (role, [])).json()["roles"] == []


def test_somebody_outside_of_the_team_learns_nobody_in_it(client, shared):
    world = shared.world

    async def _visit():
        team_id = await create_tenant(f"Other {uuid4()}", world.teamless.id)
        await select_tenant(world.teamless.id, team_id)
        await _give(world.owner, world.teamless.id, shared.id, *ALL)

    client.portal.call(_visit)
    path = f"{PERMISSIONS}/datasets/{shared.id}/sharing"
    assert _as(client, world.teamless)("GET", path).status_code == 403


def test_changes_are_saved_together_and_answered_with_the_new_state(client, shared):
    world = shared.world
    answer = _change(
        client,
        shared,
        world.owner,
        (shared.reader.id, ["read", "write"]),
        (shared.account["id"], []),
        (world.team_id, ["read"]),
    )
    assert answer.status_code == 200, answer.text
    sharing = answer.json()
    held = {grant["id"]: sorted(grant["permissions"]) for grant in sharing["grants"]}
    assert held == {
        str(world.owner.id): sorted(ALL),
        str(shared.sharer.id): sorted(ALL),
        str(shared.reader.id): ["read", "write"],
    }
    assert sharing["team"]["permissions"] == ["read"]
    assert shared.account["id"] in {account["id"] for account in sharing["candidates"]}

    before = client.portal.call(get_dataset_grants, shared.id)
    assert _change(client, shared, world.owner, (world.team_id, ["read"])).status_code == 200
    assert client.portal.call(get_dataset_grants, shared.id) == before


def test_one_refused_change_leaves_everything_as_it_was(client, shared):
    world = shared.world
    before = client.portal.call(get_dataset_grants, shared.id)
    fine = (shared.reader.id, ["read", "write"])
    for person, refused, code in (
        # Giving to the whole team takes managing it.
        (shared.sharer, (world.team_id, ["read"]), 403),
        (world.owner, (world.owner.id, ["read"]), 400),
        (world.owner, (shared.reader.id, []), 400),
        (world.owner, (uuid4(), ["read"]), 404),
        (shared.reader, (shared.account["id"], []), 403),
    ):
        answer = _change(client, shared, person, fine, refused)
        assert answer.status_code == code, answer.text
        assert client.portal.call(get_dataset_grants, shared.id) == before


def test_who_may_share_it_takes_it_back_from_the_team_but_does_not_widen_it(client, shared):
    world = shared.world
    given = (world.team_id, ["read", "write"])
    assert _change(client, shared, world.owner, given).status_code == 200
    assert _change(client, shared, shared.sharer, (world.team_id, ["read"])).status_code == 200
    assert _change(client, shared, shared.sharer, given).status_code == 403
    assert _change(client, shared, shared.sharer, (world.team_id, [])).status_code == 200
    assert _sharing(client, shared, world.owner)["team"]["permissions"] == []


def test_giving_up_the_own_right_to_share_is_saved(client, shared):
    answer = _change(client, shared, shared.sharer, (shared.sharer.id, ["read"]))
    assert (answer.status_code, answer.json()) == (200, None)
    assert _listed(client, shared)[str(shared.sharer.id)]["permissions"] == ["read"]


def test_the_sharing_is_for_people_only(client, shared):
    path = f"{PERMISSIONS}/datasets/{shared.id}/sharing"
    agent_key = _agent_key_of(client, shared.sharer)
    agent_id = _with_key(client, agent_key)("GET", "/api/v1/users/me").json()["id"]
    client.portal.call(_give, shared.world.owner, agent_id, shared.id, *ALL)
    # Through MCP a person needs the admin scope.
    key = _key_of(client, shared.world.owner)
    for send in (_with_key(client, agent_key), _with_key(client, key, FROM_MCP)):
        assert send("GET", path).status_code == 403
        assert send("PUT", path, json={"changes": []}).status_code == 403


def _overview(send, dataset_id) -> tuple[bool, dict | None]:
    answer = send("GET", "/api/v1/datasets/overview")
    assert answer.status_code == 200, answer.text
    listed = {dataset["id"]: dataset for dataset in answer.json()["datasets"]}
    return answer.json()["may_create"], listed.get(str(dataset_id))


def test_the_overview_says_with_whom_a_dataset_is_shared_to_whom_may_share_it(client, shared):
    world = shared.world
    may_create, dataset = _overview(_as(client, world.owner), shared.id)
    assert may_create is True
    assert dataset["owner"] == world.owner.email
    assert (dataset["is_yours"], dataset["permissions"]) == (True, list(ALL))
    assert dataset["shared"] == {"team_permissions": [], "others": 3}
    assert dataset["document_count"] == 0
    created = dataset["updated_at"]

    assert _change(client, shared, world.owner, (world.team_id, ["read"])).status_code == 200
    _, dataset = _overview(_as(client, shared.sharer), shared.id)
    assert dataset["updated_at"] == created
    assert dataset["is_yours"] is False
    assert dataset["shared"] == {"team_permissions": ["read"], "others": 3}
    _, dataset = _overview(_as(client, shared.reader), shared.id)
    assert (dataset["permissions"], dataset["shared"]) == (["read"], None)
    without_team = _as(client, world.teamless)("GET", "/api/v1/datasets/overview")
    assert without_team.status_code == 403

    # What sharing it asks for: a person, and the admin scope through MCP.
    key = _key_of(client, world.owner)
    _, dataset = _overview(_with_key(client, key, FROM_MCP), shared.id)
    assert dataset["shared"] is None
    _, dataset = _overview(_with_key(client, _agent_key_of(client, world.owner)), shared.id)
    assert dataset is None or dataset["shared"] is None


def test_the_overview_says_when_the_newest_document_came_in(client, shared):
    came_in = datetime(2030, 1, 2, tzinfo=timezone.utc)

    async def _add():
        async with get_relational_engine().get_async_session() as session:
            for day in (came_in - timedelta(days=1), came_in):
                session.add(Data(id=uuid4(), dataset_id=shared.id, name="x", created_at=day))
            await session.commit()

    client.portal.call(_add)
    _, dataset = _overview(_as(client, shared.reader), shared.id)
    assert dataset["document_count"] == 2
    assert dataset["updated_at"].startswith("2030-01-02T00:00:00")


def test_the_overview_says_whether_a_graph_has_anything_in_it(client, shared):
    async def _add(**values):
        async with get_relational_engine().get_async_session() as session:
            session.add(Data(id=uuid4(), dataset_id=shared.id, name="x", **values))
            await session.commit()

    def has_graph():
        return _overview(_as(client, shared.reader), shared.id)[1]["has_graph"]

    assert has_graph() is False
    client.portal.call(_add)
    assert has_graph() is False
    done = {str(shared.id): DataItemStatus.DATA_ITEM_PROCESSING_COMPLETED.value}
    client.portal.call(partial(_add, pipeline_status={"cognify_pipeline": done}))
    assert has_graph() is True


@pytest.mark.parametrize("source", ["code_repo", "code"])
def test_the_overview_says_whether_there_is_code_to_search(client, shared, source):
    done = {"cognify_pipeline": {str(shared.id): "DATA_ITEM_PROCESSING_COMPLETED"}}

    async def _add(**values):
        async with get_relational_engine().get_async_session() as session:
            session.add(Data(id=uuid4(), dataset_id=shared.id, name="x", **values))
            await session.commit()

    def has_code():
        return _overview(_as(client, shared.reader), shared.id)[1]["has_code"]

    client.portal.call(partial(_add, pipeline_status=done))
    client.portal.call(partial(_add, system_metadata={"source": source}))
    assert has_code() is False
    client.portal.call(partial(_add, system_metadata={"source": source}, pipeline_status=done))
    assert has_code() is True


def test_the_overview_says_how_far_a_graph_is_as_the_open_dataset_does(client, shared):
    reader = _as(client, shared.reader)
    done = {"cognify_pipeline": {str(shared.id): "DATA_ITEM_PROCESSING_COMPLETED"}}

    async def _store(row):
        async with get_relational_engine().get_async_session() as session:
            session.add(row)
            await session.commit()

    def _add(**values):
        client.portal.call(_store, Data(id=uuid4(), dataset_id=shared.id, name="x", **values))

    def _run(status):
        run = PipelineRun(
            pipeline_run_id=uuid4(),
            pipeline_id=uuid4(),
            pipeline_name=COGNIFY_PIPELINE_NAME,
            dataset_id=shared.id,
            status=status,
        )
        client.portal.call(_store, run)

    def state():
        listed = _overview(reader, shared.id)[1]["state"]
        opened = reader("GET", f"/api/v1/datasets/{shared.id}/contents").json()["build"]["state"]
        assert listed == opened
        return listed

    assert state() == "empty"
    _add(pipeline_status=done)
    assert state() == "ready"
    _add()
    assert state() == "behind"
    _run(PipelineRunStatus.DATASET_PROCESSING_STARTED)
    assert state() == "building"
    _run(PipelineRunStatus.DATASET_PROCESSING_ERRORED)
    assert state() == "failed"
    team = reader("GET", "/api/v1/datasets/overview").json()["team_id"]
    assert team == str(shared.world.team_id)


def test_the_overview_says_who_may_not_create_a_dataset(client, shared):
    world = shared.world
    limit = {"access": "read"}
    client.portal.call(set_member_access, world.team_id, shared.sharer.id, world.owner.id, limit)
    may_create, dataset = _overview(_as(client, shared.sharer), shared.id)
    assert (may_create, dataset["permissions"], dataset["shared"]) == (False, ["read"], None)
