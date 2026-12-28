"""Sessions as conversations.

The contract: each is named by its first question and found by it; a page follows the one before;
an entry is there however old it is; what the server does not know is said to be unknown; and only
the person whose conversation it is deletes it.
"""

from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

import pytest
from sqlalchemy import update

from cognee.api.v1.recall.recall import _resolve_session_cache_user_id
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.infrastructure.session import session_manager
from cognee.infrastructure.session.get_session_manager import get_session_manager
from cognee.modules.agents.create_agent import create_agent
from cognee.modules.operations import record_operation
from cognee.modules.session_lifecycle import conversations
from cognee.modules.session_lifecycle.metrics import accumulate_usage, make_title
from cognee.modules.session_lifecycle.models import SessionRecord
from cognee.modules.users.team_access import set_member_access
from cognee.tests.unit.modules.users.test_account_approval import _as, _use_database
from cognee.tests.unit.modules.users.test_notifications import (
    _settings,
    client,
    world,
)

URL = "/api/v1/conversations"


@pytest.fixture(autouse=True, scope="module")
def _isolated_db():
    _use_database("test_conversations")


@pytest.fixture(autouse=True)
def _no_vectors(monkeypatch):
    async def nothing(**_):
        pass

    monkeypatch.setattr(session_manager, "index_session_qa", nothing)


@pytest.fixture
def owner(client, world):  # noqa: F811
    return _as(client, world.owner)


@pytest.fixture
def dataset(owner):
    answer = owner("POST", "/api/v1/datasets", json={"name": f"ships_{uuid4().hex}"})
    return UUID(answer.json()["id"])


@pytest.fixture
def say(client, world):  # noqa: F811
    """Ask something in a conversation, or let something be remembered."""

    def say(session_id, question="", answer="Yes.", person=world.owner, dataset=None):
        async def add():
            manager = get_session_manager()
            manager.dataset_id = dataset
            return await manager.add_qa(
                user_id=str(person.id),
                session_id=session_id,
                question=question,
                context="",
                answer=answer,
            )

        return client.portal.call(add)

    return say


def _change(client, session_id, **values):  # noqa: F811
    async def change():
        async with get_relational_engine().get_async_session() as session:
            await session.execute(
                update(SessionRecord).where(SessionRecord.session_id == session_id).values(**values)
            )
            await session.commit()

    client.portal.call(change)


def _list(person, **wish):
    answer = person("GET", URL, params=wish)
    assert answer.status_code == 200, answer.text
    return answer.json()


def _titles(person, **wish):
    return [one["title"] for one in _list(person, **wish)["conversations"]]


def test_a_title_is_one_short_line():
    assert make_title("  Where is\n the Ida? ") == "Where is the Ida?"
    assert len(make_title("ship " * 90)) <= 120 and make_title("ship " * 90).endswith("ship…")
    assert make_title("") == ""


def test_a_session_of_the_mcp_server_tells_its_program(owner, say):
    for number, program in enumerate(("cursor", "visual_studio_code", "mcp", "unknown")):
        say(f"{program}_{number:016x}", program)
    say("cursor_notes", "my own name")
    say(f"search_{uuid4()}", "the search page")
    tools = {one["title"]: one["tool"] for one in _list(owner)["conversations"]}
    assert tools == {
        "cursor": "Cursor",
        "visual_studio_code": "Visual Studio Code",
        "the search page": "Cognee",
        **dict.fromkeys(("mcp", "unknown", "my own name")),
    }


def test_the_first_question_names_it_and_finds_it(owner, say):
    say("cc_one", answer="The Ida is old.")
    assert _titles(owner) == [None]
    say("cc_one", "Where is the IDA?")
    say("cc_one", "And the Eva?")
    say("two/three", "Who built it?")
    assert _titles(owner) == ["Who built it?", "Where is the IDA?"]
    assert _titles(owner, find=" ida ") == ["Where is the IDA?"]
    assert _titles(owner, find="eva") == []
    [ida] = _list(owner, tool="Claude Code")["conversations"]
    assert ida["tool"] == "Claude Code" and ida["state"] == "running"
    assert ida["dataset"] is None
    both = _list(owner)
    assert both["conversations"][0]["tool"] is None and both["tools"] == ["Claude Code"]


def test_one_from_before_titles_were_kept(client, owner, say):  # noqa: F811
    say("old", answer="Something.")
    say("old", "What was the first?")
    say("saved", answer="Something.")
    _change(client, "old", title=None)
    _change(client, "saved", title=None)
    # The next question is not the first one.
    say("old", "And the second?")
    assert _titles(owner, find="first") == ["What was the first?"]
    assert set(_titles(owner)) == {"What was the first?", None}


def test_pages_follow_one_another(owner, say, monkeypatch):
    monkeypatch.setattr(conversations, "_LIST_PAGE", 2)
    for number in range(5):
        say(f"s{number}", f"Question {number}")
    seen, page = [], _list(owner)
    seen += page["conversations"]
    while page["hasMore"]:
        page = _list(owner, after=seen[-1]["id"])
        seen += page["conversations"]
    assert [one["title"] for one in seen] == [f"Question {number}" for number in (4, 3, 2, 1, 0)]
    assert owner("GET", URL, params={"after": f"{uuid4()}:none"}).status_code == 404


def test_the_period_and_the_state(client, owner, say):  # noqa: F811
    for name in ("now", "stopped", "failed", "long ago"):
        say(name, name)
    now = datetime.now(timezone.utc)
    _change(client, "stopped", last_activity_at=now - timedelta(hours=5))
    _change(client, "failed", status="failed")
    _change(client, "long ago", last_activity_at=now - timedelta(days=40))
    states = {one["title"]: one["state"] for one in _list(owner)["conversations"]}
    assert states == {"now": "running", "stopped": "done", "failed": "failed"}
    assert "long ago" in _titles(owner, range="all")


def test_a_conversation_from_its_beginning(client, world, owner, dataset, say, monkeypatch):  # noqa: F811
    monkeypatch.setattr(conversations, "_ENTRIES_PAGE", 2)

    async def step(status, error=""):
        await get_session_manager().add_agent_trace_step(
            user_id=str(world.owner.id),
            session_id="cc_a/b",
            origin_function="search",
            status=status,
            memory_query="ports",
            error_message=error,
            generate_feedback_with_llm=False,
        )

    say("cc_a/b", "Where?", "In Bergen.", dataset=dataset)
    client.portal.call(step, "success")
    client.portal.call(step, "error", "No such port.")
    say("cc_a/b", answer="Bergen has a port.")
    [listed] = _list(owner)["conversations"]

    one = owner("GET", f"{URL}/{listed['id'].replace('/', '%2F')}").json()
    assert {key: one[key] for key in listed} == listed
    assert one["dataset"]["id"] == str(dataset) and one["mayDelete"]
    failed, saved = one["entries"]
    assert (failed["kind"], failed["ok"], failed["error"]) == ("step", False, "No such port.")
    assert (saved["kind"], saved["question"], saved["answer"]) == (
        "saved",
        "",
        "Bergen has a port.",
    )
    assert one["hasEarlier"] and one["tokens"] == 0 and one["learned"] is None

    before = owner("GET", f"{URL}/{listed['id']}", params={"before": failed["id"]}).json()
    asked, worked = before["entries"]
    assert (asked["kind"], asked["answer"], asked["score"]) == ("asked", "In Bergen.", None)
    assert worked["ok"] and worked["query"] == "ports" and not before["hasEarlier"]
    assert owner("GET", f"{URL}/{listed['id']}", params={"before": "x"}).status_code == 404


def test_cost_and_what_was_learned(client, world, owner, say):  # noqa: F811
    say("paid", "How much?")
    url = f"{URL}/{world.owner.id}:paid"

    async def use(model, cost):
        await accumulate_usage(
            session_id="paid", user_id=world.owner.id, tokens_in=70, cost_usd=cost, model=model
        )

    async def learn(outcome=None, fails=False):
        async with record_operation("improve", world.owner, session_ids=["paid"]) as operation:
            operation.set_outcome(outcome)
            if fails:
                raise ValueError

    client.portal.call(use, "openai/gpt-4o", 0.5)
    one = owner("GET", url).json()
    assert (one["cost"], one["tokens"], one["model"]) == (0.5, 70, "openai/gpt-4o")
    client.portal.call(use, "qwen-of-our-own", 0.0)
    assert owner("GET", url).json()["cost"] is None

    client.portal.call(learn)
    assert owner("GET", url).json()["learned"]["state"] == "done"
    with pytest.raises(ValueError):
        client.portal.call(learn, None, True)
    assert owner("GET", url).json()["learned"]["state"] == "failed"
    # Another person's conversation of the same name learned nothing.
    say("paid", "Mine too", person=world.member)
    member = _as(client, world.member)
    assert member("GET", f"{URL}/{world.member.id}:paid").json()["learned"] is None


def test_who_sees_and_who_deletes(client, world, owner, dataset, say):  # noqa: F811
    say("shared", "In the dataset?", dataset=dataset)
    say("own", "Nobody's business?")
    member, outsider = _as(client, world.member), _as(client, world.rejected)
    given = owner(
        "POST",
        f"/api/v1/permissions/datasets/{world.member.id}",
        params={"permission_name": "read"},
        json=[str(dataset)],
    )
    assert given.status_code == 200, given.text
    # What the owner asked is theirs alone, also about a dataset both may read.
    assert _titles(member) == []
    for name in ("shared", "own"):
        assert member("GET", f"{URL}/{world.owner.id}:{name}").status_code == 404
        assert member("DELETE", f"{URL}/{world.owner.id}:{name}").status_code == 404
    assert member("GET", "/api/v1/sessions").json()["total"] == 0
    assert member("GET", "/api/v1/sessions/stats").json()["sessions"] == 0
    assert member("GET", "/api/v1/sessions/shared").status_code == 404
    assert member("GET", f"{URL}/nothing").status_code == 404
    assert outsider("GET", URL).status_code in (401, 403)

    # Nor does the owner of the dataset and the team see what the member asked.
    say("theirs", "May I?", person=world.member, dataset=dataset)
    assert set(_titles(owner)) == {"In the dataset?", "Nobody's business?"}
    assert owner("GET", f"{URL}/{world.member.id}:theirs").status_code == 404
    assert owner("GET", "/api/v1/sessions/theirs").status_code == 404
    assert client.portal.call(_resolve_session_cache_user_id, "theirs", str(world.owner.id)) == str(
        world.owner.id
    )
    client.portal.call(
        set_member_access, world.team_id, world.member.id, world.owner.id, {"access": "read"}
    )
    assert member("DELETE", f"{URL}/{world.member.id}:theirs").status_code == 204
    assert member("DELETE", f"{URL}/{world.member.id}:theirs").status_code == 404
    assert owner("DELETE", f"{URL}/{world.owner.id}:shared").status_code == 204
    assert _titles(owner) == ["Nobody's business?"]


def test_the_conversations_of_an_agent(client, world, owner, say):  # noqa: F811
    agent, _ = client.portal.call(create_agent, "helper", world.owner)
    say("cc_agent", "What did the agent ask?", person=agent)
    [seen] = _list(owner)["conversations"]
    assert seen["title"] == "What did the agent ask?"
    assert not owner("GET", f"{URL}/{seen['id']}").json()["mayDelete"]
    assert owner("DELETE", f"{URL}/{seen['id']}").status_code == 403
    assert _titles(_as(client, world.member)) == []
    assert client.portal.call(
        _resolve_session_cache_user_id, "cc_agent", str(world.owner.id)
    ) == str(agent.id)


def test_a_server_that_keeps_none(owner, monkeypatch):
    monkeypatch.setattr(
        conversations, "get_session_manager", lambda: session_manager.SessionManager(None)
    )
    assert owner("GET", URL).status_code == 409
    assert owner("GET", f"{URL}/{uuid4()}:x").status_code == 409
    assert owner("DELETE", f"{URL}/{uuid4()}:x").status_code == 409
