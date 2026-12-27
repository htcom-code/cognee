"""What a member asks their team for, and what its owner and admins give.

The contract: a member who may only read can ask for a higher level and for a dataset they
describe; whoever manages the team gives that or less, or rejects it; the right and the answer
are saved together or not at all; and an answer stays until the person puts it away.
"""

import asyncio
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest

from cognee.modules.data.methods import create_authorized_dataset
from cognee.modules.users.api_key import hash_api_key as hashing
from cognee.modules.users.methods import get_user
from cognee.modules.users.permissions.methods import get_dataset_grants
from cognee.modules.users.team_access import set_member_access
from cognee.modules.users.tenants.methods import (
    add_user_to_tenant,
    remove_user_from_tenant,
    select_tenant,
)
from cognee.modules.users.tenants.methods.access_requests import (
    accept_access_request,
    reject_access_request,
)
from cognee.tests.unit.modules.users.test_account_approval import (
    ACCOUNT,
    SETTINGS,
    TEAMS,
    _actions,
    _as,
    _switch_on,
    _use_database,
    _with_key,
    _world,
)

LEVEL = {"kind": "access", "access": "write", "message": "I write the minutes."}
DATASET = {"kind": "dataset", "access": "read", "about": "the minutes of last year"}


@pytest.fixture(autouse=True, scope="module")
def _isolated_db():
    _use_database("test_access_requests")


@pytest.fixture(autouse=True)
def _settings(monkeypatch):
    monkeypatch.setattr(hashing, "HASH_API_KEY", True)
    _switch_on(monkeypatch, SETTINGS)


@pytest.fixture
def client():
    from fastapi.testclient import TestClient

    from cognee.api.client import app

    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client


@pytest.fixture
def team(client):
    """A team that takes no requests to join, with a member who may only read."""

    async def _prepare():
        world = await _world()
        await set_member_access(world.team_id, world.member.id, world.owner.id, {"access": "read"})
        return SimpleNamespace(
            world=world,
            reader=world.member,
            mine=f"{TEAMS}/{world.team_id}/my-access",
            open=f"{TEAMS}/{world.team_id}/access-requests",
            of_owner=(await create_authorized_dataset(f"minutes-{uuid4()}", world.owner)).id,
            of_admin=(await create_authorized_dataset(f"plans-{uuid4()}", world.admin)).id,
        )

    made = client.portal.call(_prepare)
    closed = {"accepts": False}
    path = f"{TEAMS}/{made.world.team_id}/requests"
    assert _as(client, made.world.owner)("PUT", path, json=closed).status_code == 200
    return made


def _ask(client, team, body, person=None):
    return _as(client, person or team.reader)("POST", f"{team.mine}/requests", json=body)


def _asked(client, team, body) -> str:
    """The id of a request that was just made."""
    answer = _ask(client, team, body)
    assert answer.status_code == 200, answer.text
    return answer.json()["requests"][0]["id"]


def _decide(client, team, person, request_id, decision, **body):
    return _as(client, person)("POST", f"{team.open}/{request_id}/{decision}", json=body)


def _mine(client, team) -> dict:
    answer = _as(client, team.reader)("GET", team.mine)
    assert answer.status_code == 200, answer.text
    return answer.json()


def _held(client, team, dataset_id) -> list[str]:
    given = client.portal.call(get_dataset_grants, dataset_id).grants
    return sorted(name for principal, name in given if principal == f"user:{team.reader.id}")


def test_a_reader_sees_their_level_and_whom_to_ask(client, team):
    seen = _mine(client, team)
    assert (seen["access"], seen["requests"]) == ("read", [])
    assert seen["team"]["id"] == str(team.world.team_id)
    assert seen["ask"] == [
        {"email": team.world.owner.email, "is_owner": True},
        {"email": team.world.admin.email, "is_owner": False},
    ]


def test_who_decides_sees_with_the_members_how_many_wait(client, team):
    def waiting(person):
        path = f"{TEAMS}/{team.world.team_id}/members"
        return _as(client, person)("GET", path).json()["waiting_requests"]

    assert waiting(team.world.admin) == 0
    _asked(client, team, LEVEL)
    assert (waiting(team.world.admin), waiting(team.reader)) == (1, None)


def test_a_higher_level_is_asked_for_and_given(client, team):
    world, request_id = team.world, _asked(client, team, LEVEL)
    [request] = _mine(client, team)["requests"]
    assert (request["state"], request["access"], request["given"]) == ("waiting", "write", None)
    assert _ask(client, team, LEVEL).status_code == 409

    listed = _as(client, world.admin)("GET", team.open).json()["requests"]
    assert [
        (one["id"], one["email"], one["current_access"], one["access"], one["message"])
        for one in listed
    ] == [(request_id, team.reader.email, "read", "write", LEVEL["message"])]
    assert _as(client, world.admin)("GET", ACCOUNT).json()["waiting_access_requests"] == 1
    assert _as(client, team.reader)("GET", ACCOUNT).json()["waiting_access_requests"] is None

    create = {"json": {"name": f"new-{uuid4()}"}}
    assert _as(client, team.reader)("POST", "/api/v1/datasets", **create).status_code == 403
    assert _decide(client, team, world.admin, request_id, "accept", access="write").is_success
    assert _as(client, team.reader)("POST", "/api/v1/datasets", **create).status_code == 200

    seen = _mine(client, team)
    assert seen["access"] == "write"
    assert seen["requests"][0]["given"] == {"access": "write", "dataset": None}
    assert _as(client, world.admin)("GET", team.open).json()["requests"] == []
    actions = _actions(client, user_id=team.reader.id, tenant_id=world.team_id)
    assert actions[-3:] == ["access_requested", "member_access_changed", "access_accepted"]


def test_an_answer_stays_until_the_person_puts_it_away(client, team):
    request_id = _asked(client, team, LEVEL)
    put_away = f"{team.mine}/requests/{request_id}/close"
    assert _as(client, team.reader)("POST", put_away).status_code == 409
    said = {"reason": "Ask me in January."}
    assert _decide(client, team, team.world.owner, request_id, "reject", **said).is_success
    [request] = _mine(client, team)["requests"]
    assert (request["state"], request["reason"]) == ("rejected", said["reason"])
    assert _mine(client, team)["access"] == "read"

    assert _as(client, team.world.admin)("POST", put_away).status_code == 404
    assert _as(client, team.reader)("POST", put_away).status_code == 200
    assert _mine(client, team)["requests"] == []
    assert _ask(client, team, LEVEL).status_code == 200


def test_less_than_asked_can_be_given_and_only_the_owner_makes_an_admin(client, team):
    world, request_id = team.world, _asked(client, team, {**LEVEL, "access": "admin"})
    refused = _decide(client, team, world.admin, request_id, "accept", access="admin")
    assert refused.status_code == 403
    [request] = _mine(client, team)["requests"]
    assert (request["state"], _mine(client, team)["access"]) == ("waiting", "read")

    assert _decide(client, team, world.admin, request_id, "accept", access="write").is_success
    seen = _mine(client, team)
    assert (seen["access"], seen["requests"][0]["given"]["access"]) == ("write", "write")

    again = _asked(client, team, {**LEVEL, "access": "admin"})
    # Nobody loses a right by asking for one.
    lower = _decide(client, team, world.owner, again, "accept", access="read")
    assert lower.status_code == 400
    assert _decide(client, team, world.owner, again, "accept", access="admin").is_success
    assert _mine(client, team)["access"] == "admin"


def test_a_dataset_is_described_and_whoever_gives_it_picks_it(client, team):
    world, request_id = team.world, _asked(client, team, DATASET)
    # Several can be asked for at once.
    other = _asked(client, team, {**DATASET, "about": "the plans"})
    opened = _as(client, world.owner)("GET", team.open).json()
    assert [one["about"] for one in opened["requests"]] == [DATASET["about"], "the plans"]
    assert [one["id"] for one in opened["datasets"]] == [str(team.of_owner)]

    for body, code in (
        ({"access": "read"}, 400),
        ({"access": "admin", "datasetId": str(team.of_owner)}, 400),
        ({"access": "read", "datasetId": str(team.of_admin)}, 410),
        ({"access": "read", "datasetId": str(uuid4())}, 410),
    ):
        answer = _decide(client, team, world.owner, request_id, "accept", **body)
        assert answer.status_code == code, (body, answer.text)
    assert _held(client, team, team.of_owner) == []

    given = {"access": "write", "datasetId": str(team.of_owner)}
    assert _decide(client, team, world.owner, request_id, "accept", **given).is_success
    assert _held(client, team, team.of_owner) == ["read", "write"]
    # Giving less than somebody has takes nothing away.
    given["access"] = "read"
    assert _decide(client, team, world.owner, other, "accept", **given).is_success
    assert _held(client, team, team.of_owner) == ["read", "write"]
    answers = {one["id"]: one["given"] for one in _mine(client, team)["requests"]}
    assert answers[request_id]["dataset"]["id"] == str(team.of_owner)
    assert answers[request_id]["dataset"]["name"].startswith("minutes")


def test_what_cannot_be_asked_for(client, team):
    world = team.world
    for body in (
        {**LEVEL, "access": "read"},
        {**LEVEL, "about": "a dataset"},
        {**DATASET, "about": None},
        {**DATASET, "about": "  "},
        {**DATASET, "access": "admin"},
    ):
        assert _ask(client, team, body).status_code == 400, body
    assert _ask(client, team, {**LEVEL, "access": "admin"}, world.admin).status_code == 400
    assert _mine(client, team)["requests"] == []

    async def _elsewhere():
        other = await _world()
        return other.member

    stranger = client.portal.call(_elsewhere)
    assert _ask(client, team, LEVEL, stranger).status_code == 403
    assert _as(client, stranger)("GET", team.mine).status_code == 403
    agent = _as(client, team.reader)("POST", "/api/v1/agents/create?name=helper").json()
    send = _with_key(client, agent["agentApiKey"])
    assert send("POST", f"{team.mine}/requests", json=LEVEL).status_code == 403


def test_a_withdrawn_request_is_gone_for_both(client, team):
    world, request_id = team.world, _asked(client, team, LEVEL)
    path = f"{team.mine}/requests/{request_id}"
    assert _as(client, world.admin)("DELETE", path).status_code == 404
    assert _as(client, team.reader)("DELETE", path).status_code == 200
    assert _as(client, team.reader)("DELETE", path).status_code == 409
    assert _mine(client, team)["requests"] == []
    assert _as(client, world.owner)("GET", team.open).json()["requests"] == []
    answer = _decide(client, team, world.owner, request_id, "accept", access="write")
    assert answer.status_code == 409
    assert _mine(client, team)["access"] == "read"


def test_the_requests_of_one_team_are_no_other_teams(client, team):
    request_id = _asked(client, team, LEVEL)
    other = client.portal.call(_world)
    path = f"{TEAMS}/{other.team_id}/access-requests"
    assert _as(client, other.owner)("GET", path).json()["requests"] == []
    for decision, body in (("accept", {"access": "write"}), ("reject", {})):
        answer = _as(client, other.owner)("POST", f"{path}/{request_id}/{decision}", json=body)
        assert answer.status_code == 404
    assert _mine(client, team)["requests"][0]["state"] == "waiting"


def test_of_two_decisions_at_once_one_counts(client, team):
    world, request_id = team.world, UUID(_asked(client, team, LEVEL))

    async def _both():
        return await asyncio.gather(
            accept_access_request(world.team_id, request_id, world.owner, access="write"),
            reject_access_request(world.team_id, request_id, world.admin),
            return_exceptions=True,
        )

    failed = [one for one in client.portal.call(_both) if one is not None]
    assert [type(one).__name__ for one in failed] == ["RequestConflictError"]
    seen = _mine(client, team)
    expected = {"accepted": "write", "rejected": "read"}
    assert seen["access"] == expected[seen["requests"][0]["state"]]


def test_leaving_the_team_ends_what_was_asked_for(client, team):
    world = team.world
    _asked(client, team, LEVEL)

    async def _leave_and_return():
        await remove_user_from_tenant(team.reader.id, world.team_id, world.owner.id)
        await add_user_to_tenant(team.reader.id, world.team_id, world.owner.id)
        await select_tenant(team.reader.id, world.team_id)
        team.reader = await get_user(team.reader.id)

    client.portal.call(_leave_and_return)
    assert _as(client, world.owner)("GET", team.open).json()["requests"] == []
    assert _mine(client, team)["requests"] == []
