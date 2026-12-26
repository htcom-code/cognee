"""The call log over the real app and a real database.

The contract: what a person does is recorded whatever the client says about itself, a row never
holds what was asked, and only who manages a team sees the calls of its other members.
"""

import asyncio
import pathlib
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from anyio.from_thread import start_blocking_portal
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, update

import cognee
from cognee.base_config import get_base_config
from cognee.modules.call_log.actions import find_action
from cognee.modules.call_log.config import get_call_log_config
from cognee.modules.call_log.methods import get_calls, record_call
from cognee.modules.call_log.models import CallLog

_SYSTEM_ROOT = str(pathlib.Path(__file__).resolve().parents[3] / ".cognee_system" / "test_call_log")
PASSWORD = "a-long-test-password"


def _engine():
    from cognee.infrastructure.databases.relational import get_relational_engine

    return get_relational_engine()


@pytest.fixture(autouse=True, scope="module")
def _isolated_db():
    from cognee.infrastructure.databases.relational.create_relational_engine import (
        create_relational_engine,
    )

    previous_root = get_base_config().system_root_directory
    cognee.config.system_root_directory(_SYSTEM_ROOT)
    create_relational_engine.cache_clear()

    async def _create():
        await _engine().delete_database()
        await _engine().create_database()

    asyncio.run(_create())
    yield
    asyncio.run(_engine().delete_database())
    # The test files after this one use the database of the whole run.
    cognee.config.system_root_directory(previous_root)
    create_relational_engine.cache_clear()


@pytest.fixture(autouse=True)
def _empty_log(server, team):
    async def _clear():
        async with _engine().get_async_session() as session:
            await session.execute(delete(CallLog))
            await session.commit()

    _written(server)
    server.portal.call(_clear)
    get_call_log_config.cache_clear()
    yield
    _written(server)
    get_call_log_config.cache_clear()


@pytest.fixture(scope="module")
def server():
    """A client factory whose requests share one event loop, as in the running server.

    The log is written after the answer, on that loop.
    """
    from cognee.api.client import app

    with start_blocking_portal() as portal:

        def client(**kwargs) -> TestClient:
            made = TestClient(app, **kwargs)
            made.portal = portal
            return made

        client.portal = portal
        yield client


def _written(server) -> None:
    from cognee.infrastructure.background_tasks import wait_for_background_tasks

    assert server.portal.call(wait_for_background_tasks, 10)


class Person:
    """An account and its signed-in client: a bearer token, or a browser's cookie."""

    def __init__(self, server, name: str, is_superuser: bool = False):
        from cognee.modules.users.methods import create_user

        self.email = f"{name}-{uuid4().hex[:8]}@example.com"
        self.id = asyncio.run(
            create_user(self.email, PASSWORD, is_verified=True, is_superuser=is_superuser)
        ).id
        self.server = server
        self.browser = server()
        login = self.browser.post(
            "/api/v1/auth/login", data={"username": self.email, "password": PASSWORD}
        )
        assert login.status_code == 200
        self.token = login.json()["access_token"]
        self.api = server(headers={"Authorization": f"Bearer {self.token}"})

    def log(self, **filters) -> dict:
        _written(self.server)
        answer = self.api.get("/api/v1/activity/calls", params=filters)
        assert answer.status_code == 200, answer.text
        return answer.json()

    def actions(self, **filters) -> list[tuple[str, str | None]]:
        return [(call["action"], call["userEmail"]) for call in self.log(**filters)["calls"]]


@pytest.fixture(scope="module")
def team(server):
    owner, admin, member, stranger = (
        # The first team of a server is created by its superuser.
        Person(server, name, is_superuser=name == "owner")
        for name in ("owner", "admin", "member", "stranger")
    )
    created = owner.api.post("/api/v1/permissions/tenants", params={"tenant_name": "Example"})
    team_id = created.json()["tenant_id"]
    for person in (admin, member):
        added = owner.api.post(
            f"/api/v1/permissions/users/{person.id}/tenants", params={"tenant_id": team_id}
        )
        assert added.status_code == 200, added.text
        person.api.post("/api/v1/permissions/tenants/select", json={"tenantId": team_id})
    granted = owner.api.post(
        f"/api/v1/permissions/capabilities/{admin.id}",
        params={"capability": "manage_users", "tenant_id": team_id},
    )
    assert granted.status_code == 200, granted.text
    return owner, admin, member, stranger, team_id


def test_find_action_ignores_reads_and_background_requests():
    dataset_id = uuid4()
    assert find_action("DELETE", f"/api/v1/datasets/{dataset_id}") == (
        "delete_dataset",
        {"dataset_id": dataset_id},
    )
    assert find_action("POST", "/api/v1/recall/")[0] == "recall"
    for method, path in (
        ("GET", "/api/v1/datasets"),
        ("GET", "/api/v1/recall"),
        ("POST", "/api/v1/auth/refresh"),
        ("OPTIONS", "/api/v1/recall"),
    ):
        assert find_action(method, path) is None


def test_source_and_dataset(team):
    owner = team[0]
    made = owner.browser.post("/api/v1/datasets", json={"name": "by-web"})
    assert made.status_code == 200
    owner.api.post("/api/v1/datasets", json={"name": "by-api"})
    owner.api.post(
        "/api/v1/datasets",
        json={"name": "by-mcp"},
        headers={"X-Cognee-Client": "mcp", "X-Cognee-Tool": "create_dataset"},
    )

    calls = owner.log()["calls"]
    assert [(c["source"], c["tool"], c["datasets"][0]["name"]) for c in calls] == [
        ("mcp", "create_dataset", "by-mcp"),
        ("api", None, "by-api"),
        ("web", None, "by-web"),
    ]
    assert all(c["success"] and c["team"] == "Example" for c in calls)
    assert owner.actions(source="web") == [("create_dataset", owner.email)]


def test_first_uses_of_an_account(team):
    member = team[2]

    def uses():
        _written(member.server)
        account = member.api.get("/api/v1/account").json()
        return account["has_asked"], account["has_connected"]

    async def record(**call):
        await record_call(user_id=member.id, tenant_id=None, duration_ms=1, **call)

    portal = member.server.portal
    portal.call(lambda: record(source="web", action="recall", success=False))
    portal.call(lambda: record(source="web", action="create_dataset", success=True))
    assert uses() == (False, False)
    portal.call(lambda: record(source="web", action="recall", success=True))
    assert uses() == (True, False)
    portal.call(lambda: record(source="mcp", action="create_dataset", success=True))
    assert uses() == (True, True)


def test_a_label_does_not_keep_an_action_out(team):
    """A request that calls itself an MCP read is recorded as what it does."""
    owner = team[0]
    dataset_id = owner.api.post("/api/v1/datasets", json={"name": "to-delete"}).json()["id"]
    answer = owner.api.delete(
        f"/api/v1/datasets/{dataset_id}",
        headers={"X-Cognee-Client": "mcp", "X-Cognee-Tool": "list_datasets"},
    )
    assert answer.headers["X-Cognee-Call-Logged"] == "1"
    call = owner.log()["calls"][0]
    assert call["action"] == "delete_dataset"
    assert call["datasets"] == [{"state": "deleted", "name": None}]


def test_recall_names_the_datasets_it_searched(team):
    owner = team[0]
    dataset_id = owner.api.post("/api/v1/datasets", json={"name": "searched"}).json()["id"]
    owner.api.post("/api/v1/recall", json={"query": "anything", "dataset_ids": [dataset_id]})
    call = owner.log()["calls"][0]
    assert (call["action"], call["datasets"]) == (
        "recall",
        [{"state": "readable", "name": "searched"}],
    )


def test_nothing_that_was_asked_is_kept(team):
    owner = team[0]
    owner.api.post("/api/v1/recall", json={"query": "a very private question"})
    owner.api.post("/api/v1/search?note=private-note", json={"query": "a very private question"})

    async def _dump():
        async with _engine().get_async_session() as session:
            rows = (await session.scalars(select(CallLog))).all()
            return [
                {c.name: getattr(row, c.name) for c in CallLog.__table__.columns} for row in rows
            ]

    _written(owner.server)
    rows = owner.server.portal.call(_dump)
    assert {row["action"] for row in rows} == {"recall", "search"}
    assert "private" not in repr(rows)


def test_who_sees_whose_calls(team):
    owner, admin, member, stranger, _ = team
    for person in (owner, admin, member, stranger):
        person.api.post("/api/v1/datasets", json={"name": "own"})
    everyone = {("create_dataset", p.email) for p in (owner, admin, member)}

    assert set(owner.actions()) == set(admin.actions()) == everyone
    assert owner.log()["seesTeam"] and admin.log()["seesTeam"]
    assert set(member.actions()) == {("create_dataset", member.email)}
    assert not member.log()["seesTeam"]
    assert set(stranger.actions()) == {("create_dataset", stranger.email)}
    # Asking for somebody else's by id gives a member nothing.
    assert member.actions(user_id=str(owner.id)) == []
    assert owner.actions(user_id=str(member.id)) == [("create_dataset", member.email)]

    # The dataset of the member is not shared: the owner learns that it exists, not its name.
    seen = owner.log(user_id=str(member.id))["calls"][0]
    assert seen["datasets"] == [{"state": "private", "name": None}]


def test_calls_outside_the_team_stay_with_their_caller(team):
    owner, _, member, _, team_id = team
    member.api.post("/api/v1/permissions/tenants/select", json={"tenantId": None})
    member.api.post("/api/v1/datasets", json={"name": "personal"})
    member.api.post("/api/v1/permissions/tenants/select", json={"tenantId": team_id})

    assert ("create_dataset", member.email) in member.actions()
    assert ("create_dataset", member.email) not in owner.actions()
    # Its caller reads the name from inside the team too.
    made = next(c for c in member.log()["calls"] if c["action"] == "create_dataset")
    assert made["datasets"] == [{"state": "readable", "name": "personal"}]

    owner.api.post("/api/v1/permissions/tenants/select", json={"tenantId": None})
    try:
        assert not owner.log()["seesTeam"]
        assert {email for _, email in owner.actions()} == {owner.email}
    finally:
        owner.api.post("/api/v1/permissions/tenants/select", json={"tenantId": team_id})


def test_share_is_one_row_with_its_target(team):
    owner, _, member, _, team_id = team
    dataset_id = owner.api.post("/api/v1/datasets", json={"name": "shared"}).json()["id"]
    headers = {"X-Cognee-Call-Id": "one-click"}
    for permission in ("read", "write"):
        owner.api.post(
            f"/api/v1/permissions/datasets/{team_id}",
            params={"permission_name": permission},
            json=[dataset_id],
            headers=headers,
        )
    # Another target under the same id is another row, and a refused one too.
    owner.api.post(
        f"/api/v1/permissions/datasets/{member.id}",
        params={"permission_name": "read"},
        json=[dataset_id],
        headers=headers,
    )
    refused = member.api.post(
        f"/api/v1/permissions/datasets/{owner.id}",
        params={"permission_name": "read"},
        json=[dataset_id],
    )
    assert refused.status_code == 403

    shares = [c for c in owner.log()["calls"] if c["action"] == "share_dataset"]
    assert [(c["userEmail"], c["success"], c["target"]) for c in shares] == [
        (member.email, False, None),
        (owner.email, True, member.email),
        (owner.email, True, "Example"),
    ]
    assert all(c["datasets"] == [{"state": "readable", "name": "shared"}] for c in shares)


def test_sharing_and_adding_several_at_once_names_all_of_them(team):
    owner, _, member, stranger, team_id = team
    created = owner.api.post("/api/v1/datasets", json={"name": "shared at once"})
    dataset_id = created.json()["id"]
    changes = [{"principalId": str(id_), "permissions": ["read"]} for id_ in (member.id, team_id)]
    shared = owner.api.put(
        f"/api/v1/permissions/datasets/{dataset_id}/sharing", json={"changes": changes}
    )
    assert shared.status_code == 200, shared.text
    added = owner.api.post(
        f"/api/v1/permissions/tenants/{team_id}/new-members",
        json={
            "members": [{"userId": str(stranger.id)}],
            "shares": [{"datasetId": dataset_id, "permissions": ["read"]}],
        },
    )
    assert added.status_code == 200, added.text

    calls = {c["action"]: c for c in owner.log()["calls"]}
    # The team is the one of all tests here.
    owner.api.delete(f"/api/v1/permissions/tenants/{team_id}/users/{stranger.id}")
    assert calls["share_dataset"]["target"] == ", ".join(sorted([member.email, "Example"]))
    assert calls["add_team_member"]["target"] == stranger.email
    for action in ("share_dataset", "add_team_member"):
        assert calls[action]["team"] == "Example"
        assert [one["name"] for one in calls[action]["datasets"]] == ["shared at once"]


def test_member_changes_go_to_the_team_they_change(team):
    owner, _, _, stranger, team_id = team
    refused = stranger.api.delete(f"/api/v1/permissions/tenants/{team_id}/users/{owner.id}")
    assert refused.status_code == 403
    assert owner.actions() == []

    owner.api.post("/api/v1/permissions/tenants/select", json={"tenantId": None})
    owner.api.post(
        f"/api/v1/permissions/users/{stranger.id}/tenants", params={"tenant_id": team_id}
    )
    owner.api.post("/api/v1/permissions/tenants/select", json={"tenantId": team_id})
    owner.api.delete(f"/api/v1/permissions/tenants/{team_id}/users/{stranger.id}")
    changes = {
        c["action"]: (c["team"], c["target"])
        for c in owner.log()["calls"]
        if c["action"].endswith("team_member")
    }
    assert changes == {
        "add_team_member": ("Example", stranger.email),
        "remove_team_member": ("Example", stranger.email),
    }


def test_tool_calls_the_mcp_server_reports(team):
    member = team[2]
    for body in (
        {"tool": "list_datasets", "success": True, "duration_ms": 12},
        {"tool": "recall", "success": False, "duration_ms": 3, "dataset_ids": [str(uuid4())]},
    ):
        assert member.api.post("/api/v1/activity/calls", json=body).status_code == 204
    assert member.actions(source="mcp", success=True) == [("list_datasets", member.email)]
    assert member.actions(success=False) == [("recall", member.email)]
    bad = {"tool": "what is <this>?", "success": True, "duration_ms": 1}
    assert member.api.post("/api/v1/activity/calls", json=bad).status_code == 400


def test_nobody_signed_in(server):
    nobody = server()
    assert nobody.get("/api/v1/activity/calls").status_code == 401
    answer = nobody.post("/api/v1/recall", json={"query": "x"})
    assert answer.status_code == 401
    assert "X-Cognee-Call-Logged" not in answer.headers


def test_retention(team, monkeypatch):
    from cognee.modules.call_log.methods import record_call as module_function
    from cognee.modules.users.methods import get_user

    module = __import__(module_function.__module__, fromlist=["_last_purge"])
    member = team[2]

    async def _write(action):
        await record_call(
            user_id=member.id,
            tenant_id=None,
            source="api",
            action=action,
            success=True,
            duration_ms=1,
        )

    async def _actions():
        async with _engine().get_async_session() as session:
            return set((await session.scalars(select(CallLog.action))).all())

    async def _run():
        await _write("old")
        async with _engine().get_async_session() as session:
            await session.execute(
                update(CallLog).values(created_at=datetime.now(timezone.utc) - timedelta(days=91))
            )
            await session.commit()
        # Unset: kept.
        monkeypatch.setattr(module, "_last_purge", None)
        await _write("kept")
        assert await _actions() == {"old", "kept"}

        monkeypatch.setenv("CALL_LOG_RETENTION_DAYS", "90")
        get_call_log_config.cache_clear()
        seen = await get_calls(await get_user(member.id))
        assert [call["action"] for call in seen["calls"]] == ["kept"]
        await _write("new")
        assert await _actions() == {"kept", "new"}

    asyncio.run(_run())


def test_a_failing_log_does_not_fail_the_call(team, monkeypatch):
    owner = team[0]
    module = __import__(record_call.__module__, fromlist=["get_relational_engine"])

    def broken():
        raise RuntimeError("no database")

    monkeypatch.setattr(module, "get_relational_engine", broken)
    assert owner.api.post("/api/v1/datasets", json={"name": "still-made"}).status_code == 200
