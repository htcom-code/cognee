"""Sessions as conversations.

The contract: each is named by its first question and found by it; a page follows the one before;
an entry is there however old it is; what the server does not know is said to be unknown; and only
the person whose conversation it is deletes it. What failed and what was rated low is counted, and
a model without a price has no cost instead of 0.
"""

from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select, update

from cognee.api.v1.recall.recall import _resolve_session_cache_user_id
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.infrastructure.session import session_manager
from cognee.infrastructure.session.get_session_manager import get_session_manager
from cognee.modules.agents.create_agent import create_agent
from cognee.modules.operations import record_operation
from cognee.modules.session_lifecycle import conversations
from cognee.modules.session_lifecycle.metrics import accumulate_usage, make_title
from cognee.modules.session_lifecycle.models import SessionRecord
from cognee.modules.users.approval.administrators import set_administrator
from cognee.modules.users.models import AccessEvent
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


def _counts(person, **wish):
    return _list(person, **wish)["counts"]


def test_what_failed_and_what_was_rated_low(client, world, owner, say):  # noqa: F811
    whose = {"user_id": str(world.owner.id), "session_id": "cc_rated"}
    first = say("cc_rated", "First?")
    second = say("cc_rated", "Second?")
    say("fine", "Fine?")
    say("broken", "Broken?")

    async def fail():
        await get_session_manager().add_agent_trace_step(
            user_id=str(world.owner.id),
            session_id="broken",
            origin_function="search",
            status="error",
            generate_feedback_with_llm=False,
        )

    async def rate(qa_id, score, **more):
        assert await get_session_manager().add_feedback(
            **whose, qa_id=qa_id, feedback_score=score, **more
        )

    async def withdraw(qa_id):
        assert await get_session_manager().delete_feedback(**whose, qa_id=qa_id)

    def low():
        return {one["title"]: one["low"] for one in _list(owner)["conversations"]}["First?"]

    client.portal.call(fail)
    client.portal.call(fail)
    client.portal.call(rate, first, 1)
    client.portal.call(rate, second, 2)
    assert low() == 2
    # The same again, still low, and only words.
    client.portal.call(rate, first, 1)
    client.portal.call(rate, first, 2)
    client.portal.call(rate, first, None)
    assert low() == 2
    client.portal.call(rate, first, 3)
    assert low() == 1
    # People rate an answer also when the conversation is over.
    _change(client, "cc_rated", status="completed")
    client.portal.call(withdraw, second)
    client.portal.call(withdraw, second)
    assert low() == 0
    client.portal.call(rate, first, 1)

    assert _titles(owner, sign="low") == ["First?"]
    [broken] = _list(owner, sign="failed")["conversations"]
    assert (broken["title"], broken["failed"], broken["low"]) == ("Broken?", 2, 0)
    assert owner("GET", URL, params={"sign": "other"}).status_code in (400, 422)
    counts = {"all": 3, "failed": 1, "low": 1}
    for wish in ({}, {"sign": "low"}, {"find": "fine"}, {"tool": "Claude Code"}, {"find": "x"}):
        assert _counts(owner, **wish) == counts, wish

    # What was said leaves the cache; what it was rated stays.
    async def drop():
        await get_session_manager().delete_session(**whose)

    client.portal.call(drop)
    assert low() == 1
    now = datetime.now(timezone.utc)
    _change(client, "cc_rated", last_activity_at=now - timedelta(days=2))
    assert _counts(owner, range="24h") == {"all": 2, "failed": 1, "low": 0}
    one = owner("GET", f"{URL}/{world.owner.id}:cc_rated").json()
    assert (one["sessionId"], one["low"], one["failed"]) == ("cc_rated", 1, 0)


def test_an_answer_that_comes_with_its_rating(client, world, owner):  # noqa: F811
    async def add(score):
        await get_session_manager().add_qa(
            user_id=str(world.owner.id),
            session_id="rated",
            question="Told later?",
            context="",
            answer="Yes.",
            feedback_score=score,
        )

    client.portal.call(add, 2)
    client.portal.call(add, 5)
    assert _list(owner)["conversations"][0]["low"] == 1


def test_a_rating_from_before_they_were_counted(client, world, owner, say):  # noqa: F811
    whose = {"user_id": str(world.owner.id), "session_id": "old"}
    old = say("old", "Old?")

    async def rate():
        await get_session_manager().add_feedback(**whose, qa_id=old, feedback_score=1)

    async def withdraw():
        await get_session_manager().delete_feedback(**whose, qa_id=old)

    client.portal.call(rate)
    _change(client, "old", low_rated_count=0)
    client.portal.call(withdraw)
    assert _list(owner)["conversations"][0]["low"] == 0


USAGE = f"{URL}/usage"
OWN_MODEL = "ollama/model-of-harbor:9b"


@pytest.fixture
def use(client, world):  # noqa: F811
    def use(session_id, model, read, wrote, cost=0.0, person=world.owner):
        async def add():
            await accumulate_usage(
                session_id=session_id,
                user_id=person.id,
                tokens_in=read,
                tokens_out=wrote,
                cost_usd=cost,
                model=model,
            )

        client.portal.call(add)

    return use


@pytest.fixture
def administrator(client, world):  # noqa: F811
    """The owner of the team, who runs the server as well."""
    client.portal.call(set_administrator, world.owner.id, True, world.administrator)
    send = _as(client, world.owner)
    yield send
    send("PUT", f"{USAGE}/price", json={"model": OWN_MODEL, "price": None})


def _usage(person, **wish):
    answer = person("GET", USAGE, params=wish)
    assert answer.status_code == 200, answer.text
    return {one.pop("model"): one for one in answer.json()["models"]}


def test_a_price_counts_for_what_was_used_before(client, world, administrator, say, use):  # noqa: F811
    me = world.owner
    for name in ("one", "two"):
        say(name, name)
        use(name, OWN_MODEL, 1_000_000, 500_000)
    use("two", "openai/gpt-4o", 100, 10, 0.25)
    # Used before the server learned its price: 0 was stored for it.
    use("one", "openai/gpt-4o", 1_000_000, 0)
    url = f"{URL}/{me.id}"
    unknown = {"conversations": 2, "read": 2_000_000, "wrote": 1_000_000, "cost": None}
    known = {"conversations": 2, "read": 1_000_100, "wrote": 10, "cost": 2.75, "price": None}
    assert _usage(administrator) == {
        OWN_MODEL: {**unknown, "price": None},
        "openai/gpt-4o": known,
    }
    assert administrator("GET", USAGE).json()["maySetPrice"]
    assert administrator("GET", f"{url}:one").json()["cost"] is None

    price = {"read": 0.5, "wrote": 2.0}
    wish = {"model": OWN_MODEL, "price": price}
    saved = administrator("PUT", f"{USAGE}/price", json=wish, params={"range": "7d"})
    assert saved.status_code == 200, saved.text
    assert saved.json() == administrator("GET", USAGE).json()
    assert _usage(administrator)[OWN_MODEL] == {**unknown, "cost": 3.0, "price": price}
    assert administrator("GET", f"{url}:one").json()["cost"] == 1.5 + 2.5
    assert administrator("GET", f"{url}:two").json()["cost"] == 1.5 + 0.25

    # Free is not the same as unknown.
    wish["price"] = {"read": 0, "wrote": 0}
    administrator("PUT", f"{USAGE}/price", json=wish)
    assert _usage(administrator)[OWN_MODEL]["cost"] == 0
    assert administrator("GET", f"{url}:two").json()["cost"] == 0.25
    wish["price"] = None
    administrator("PUT", f"{USAGE}/price", json=wish)
    assert _usage(administrator)[OWN_MODEL] == {**unknown, "price": None}

    async def changes():
        async with get_relational_engine().get_async_session() as session:
            rows = await session.scalars(
                select(AccessEvent.details)
                .where(AccessEvent.action == "settings_changed")
                .order_by(AccessEvent.id)
            )
            return [row for row in rows if row["subject"] == OWN_MODEL]

    recorded = client.portal.call(changes)
    assert len(recorded) == 3
    assert recorded[0]["changes"][0] == {"name": "read", "before": None, "after": "0.5"}


def test_whose_usage_and_of_when(client, world, owner, say, use):  # noqa: F811
    say("mine", "Mine?")
    use("mine", OWN_MODEL, 10, 1)
    say("theirs", "Theirs?", person=world.member)
    use("theirs", OWN_MODEL, 500, 1, person=world.member)
    assert _usage(owner)[OWN_MODEL]["read"] == 10
    _change(client, "mine", last_activity_at=datetime.now(timezone.utc) - timedelta(days=3))
    assert _usage(owner, range="24h") == {}
    assert _usage(owner, range="7d")[OWN_MODEL]["conversations"] == 1


def test_who_sets_a_price(client, world, administrator, say, use):  # noqa: F811
    wish = {"model": OWN_MODEL, "price": {"read": 1, "wrote": 1}}
    member = _as(client, world.member)
    for person in (_as(client, world.admin), member):
        assert person("PUT", f"{USAGE}/price", json=wish).status_code == 403
        assert not person("GET", USAGE).json()["maySetPrice"]
    known = administrator("PUT", f"{USAGE}/price", json={**wish, "model": "openai/gpt-4o"})
    assert (known.status_code, known.json()["code"]) == (409, "price_known")
    for wrong in ({"price": {"read": -1, "wrote": 1}}, {"price": {"read": 1}}, {"model": ""}):
        answer = administrator("PUT", f"{USAGE}/price", json={**wish, **wrong})
        assert answer.status_code in (400, 422), wrong
    assert administrator("PUT", f"{USAGE}/price", json={"model": OWN_MODEL}).status_code != 200

    # One price for the whole server, whoever asks.
    say("theirs", "Theirs?", person=world.member)
    use("theirs", OWN_MODEL, 1_000_000, 0, person=world.member)
    assert _usage(member)[OWN_MODEL]["cost"] is None
    assert administrator("PUT", f"{USAGE}/price", json=wish).status_code == 200
    assert _usage(member)[OWN_MODEL]["cost"] == 1.0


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
    assert owner("GET", USAGE).status_code == 409
    assert owner("GET", f"{URL}/{uuid4()}:x").status_code == 409
    assert owner("DELETE", f"{URL}/{uuid4()}:x").status_code == 409
