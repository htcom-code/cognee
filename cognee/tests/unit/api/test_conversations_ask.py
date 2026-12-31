"""Asking on the search page.

The contract: an answer comes with the text it was made from and the documents that is in; finding
only asks no model; every turn can be read again; and a conversation is one person's, about one
dataset.
"""

import sys
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

import litellm
import pytest

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.infrastructure.llm.exceptions import LLMInputTooLongError
from cognee.infrastructure.llm.LLMGateway import LLMGateway
from cognee.infrastructure.session import session_manager
from cognee.infrastructure.session.get_session_manager import get_session_manager
from cognee.modules.agents.create_agent import create_agent
from cognee.modules.data.models import Data
from cognee.modules.graph.methods import name_things
from cognee.modules.integrations.models.McpSource import McpWrite
from cognee.modules.retrieval import every_word_retriever
from cognee.modules.retrieval.exceptions.exceptions import NoDataError
from cognee.modules.retrieval.hybrid_retriever import HybridRetriever
from cognee.modules.session_lifecycle import conversations
from cognee.tests.unit.api.test_conversations import (
    URL,
    _no_vectors,
    _settings,
    client,
    dataset,
    owner,
    say,
    world,
)
from cognee.tests.unit.modules.users.test_account_approval import _as, _use_database


@pytest.fixture(autouse=True, scope="module")
def _isolated_db():
    _use_database("test_conversations_ask")


@pytest.fixture
def document(client, dataset, world):  # noqa: F811
    async def add():
        async with get_relational_engine().get_async_session() as session:
            data = Data(id=uuid4(), name="ships", dataset_id=dataset, owner_id=world.owner.id)
            session.add(data)
            await session.commit()
            return data.id

    return client.portal.call(add)


def _found(document):
    return {
        "chunks": [
            SimpleNamespace(payload={"text": "The Ida is of 1904.", "document_id": str(document)}),
            SimpleNamespace(payload={"text": "Gone.", "document_id": str(uuid4())}),
        ],
        "chunk_summaries": {},
        "entities": [{"id": "ida", "name": "Ida", "type": "Ship", "edges": [{"text": "is old"}]}],
        "facts": [
            {
                "id": "2",
                "text": "Ida was built in 1904",
                "source_id": "ida",
                "target_id": "yard",
            }
        ],
    }


@pytest.fixture
def graph(monkeypatch):
    """Two things, a piece of a document and a function. It counts how often it is opened."""
    nodes = {
        "ida": {"type": "Entity", "name": "Ida"},
        "yard": {"type": "Entity", "name": "Yard"},
        "piece": {"type": "DocumentChunk", "text": "The Ida is of 1904."},
        "f1": {"type": "CodeSymbol", "name": "ships.find_ship", "symbol_kind": "function"},
    }
    state = SimpleNamespace(opened=0)

    async def get_nodes(ids):
        return [{"id": one, **nodes[one]} for one in ids if one in nodes]

    async def get_entity_type_names(_):
        return {"ida": "ship"}

    async def engine():
        state.opened += 1
        return SimpleNamespace(get_nodes=get_nodes, get_entity_type_names=get_entity_type_names)

    monkeypatch.setattr(name_things, "get_graph_engine", engine)
    return state


@pytest.fixture
def search(monkeypatch, document, graph):
    """The search itself, which keeps an answered turn as the real one does."""
    state = SimpleNamespace(calls=[], objects=_found(document), answer="In 1904.", error=None)

    async def search(question, *, user, dataset_ids, session_id, only_context=None, **wish):
        state.calls.append({"session_id": session_id, "only_context": only_context, **wish})
        if state.error:
            raise state.error
        if only_context is False and session_id:
            manager = get_session_manager(dataset_id=dataset_ids[0])
            await manager.add_qa(
                user_id=str(user.id),
                session_id=session_id,
                question=question,
                context="",
                answer=state.answer,
            )
        partly = {"context_used": {"used": 4, "found": 9}} if only_context is False else {}
        return [{"objects_result": state.objects, "text_result": [state.answer], **partly}]

    monkeypatch.setattr(sys.modules["cognee.api.v1.search.search"], "search", search)
    return state


def _ask(person, dataset, question="When?", way="answer", conversation=None, **more):  # noqa: F811
    return person(
        "POST",
        f"{URL}/ask",
        json={
            "datasetId": str(dataset),
            "question": question,
            "way": way,
            "conversationId": conversation,
            **more,
        },
    )


def test_an_answer_with_what_it_is_from(owner, dataset, document, search):  # noqa: F811
    asked = _ask(owner, dataset, " When? ")
    assert asked.status_code == 200, asked.text
    turn = asked.json()["turn"]
    assert turn["question"] == "When?"
    assert turn["found"] == {
        "way": "answer",
        "answer": "In 1904.",
        "passages": [
            {"document": {"id": str(document), "name": "ships"}, "text": "The Ida is of 1904."},
            {"document": None, "text": "Ida (Ship)\nis old"},
            {"document": None, "text": "Ida was built in 1904"},
            {"document": None, "text": "Gone."},
        ],
        "partly": True,
        "things": [
            {"id": "ida", "name": "Ida", "type": "ship"},
            {"id": "yard", "name": "Yard", "type": "Entity"},
        ],
    }
    read = owner("GET", f"{URL}/{asked.json()['conversationId']}").json()
    [entry] = read["entries"]
    assert (entry["id"], entry["found"]) == (turn["id"], turn["found"])
    assert entry["at"] == turn["at"]
    assert read["dataset"]["id"] == str(dataset)


def test_it_brings_back_as_much_as_wished(owner, dataset, search):  # noqa: F811
    assert _ask(owner, dataset, results=5).status_code == 200
    assert _ask(owner, dataset).status_code == 200
    assert [call.get("top_k") for call in search.calls] == [5, None]
    assert _ask(owner, dataset, results=0).status_code in (400, 422)


def test_a_conversation_goes_on(owner, dataset, search, say):  # noqa: F811
    first = _ask(owner, dataset).json()["conversationId"]
    again = _ask(owner, dataset, conversation=first).json()
    only = _ask(owner, dataset, "Show it", "passages", first).json()
    assert again["conversationId"] == only["conversationId"] == first
    assert search.calls[0]["session_id"] == search.calls[2]["session_id"]
    assert [call["only_context"] for call in search.calls] == [False, False, True]
    entries = owner("GET", f"{URL}/{first}").json()["entries"]
    assert [one["question"] for one in entries] == ["When?", "When?", "Show it"]
    assert entries[1]["id"] == again["turn"]["id"] != entries[0]["id"]
    assert all(one["found"]["passages"] for one in entries)
    assert entries[2]["found"]["answer"] is None and not entries[2]["found"]["partly"]

    say("elsewhere", "Asked by a program?")
    listed = owner("GET", URL, params={"begunIn": "search", "range": "all"}).json()
    ids = [one["id"] for one in listed["conversations"]]
    assert first in ids and not any("elsewhere" in id_ for id_ in ids)
    other = next(
        one for one in owner("GET", URL).json()["conversations"] if one["id"].endswith(":elsewhere")
    )
    assert owner("GET", f"{URL}/{other['id']}").json()["entries"][0]["found"] is None
    assert _ask(owner, dataset, conversation=other["id"]).status_code == 404


@pytest.mark.parametrize("way", ["answer", "passages"])
@pytest.mark.parametrize("how", ["no graph", "nothing in it"])
def test_nothing_found_is_no_error(owner, dataset, search, way, how):  # noqa: F811
    if how == "no graph":
        search.error = NoDataError()
    else:
        search.objects = {"chunks": [], "entities": [], "facts": []}
    asked = _ask(owner, dataset, way=way)
    assert asked.status_code == 200, asked.text
    nothing = {"way": way, "answer": None, "passages": [], "partly": False}
    if way == "answer":
        nothing["things"] = []
    assert asked.json()["turn"]["found"] == nothing
    read = owner("GET", f"{URL}/{asked.json()['conversationId']}").json()
    assert [one["found"] for one in read["entries"]] == [nothing]


@pytest.mark.parametrize(
    "error, status, code",
    [
        (LLMInputTooLongError(), 422, "input_too_long"),
        (
            litellm.exceptions.APIConnectionError("down", model="m", llm_provider="ollama"),
            502,
            "no_answer",
        ),
        (None, 502, "no_answer"),
    ],
)
def test_what_goes_wrong_has_a_code(owner, dataset, search, error, status, code):  # noqa: F811
    search.error, search.answer = error, " "
    asked = _ask(owner, dataset)
    assert (asked.status_code, asked.json()["code"]) == (status, code)
    assert "down" not in asked.json()["detail"]


def test_only_ones_own_and_about_one_dataset(client, world, owner, dataset, search):  # noqa: F811
    begun = _ask(owner, dataset).json()["conversationId"]
    other = owner("POST", "/api/v1/datasets", json={"name": f"other_{uuid4().hex}"}).json()["id"]
    refused = _ask(owner, other, conversation=begun)
    assert (refused.status_code, refused.json()["code"]) == (409, "other_dataset")
    assert _ask(owner, uuid4()).status_code in (403, 404)
    stranger = _as(client, world.rejected)
    assert _ask(stranger, dataset).status_code in (403, 404)
    assert _ask(owner, dataset, conversation=f"{uuid4()}:search_x").status_code == 404
    assert _ask(owner, dataset, conversation="nonsense").status_code == 404
    assert _ask(owner, dataset, question="  ").status_code in (400, 422)
    assert len(search.calls) == 1


def test_a_server_that_keeps_no_conversations(owner, dataset, search, monkeypatch):  # noqa: F811
    monkeypatch.setattr(
        conversations, "get_session_manager", lambda **_: session_manager.SessionManager(None)
    )
    asked = _ask(owner, dataset)
    assert asked.status_code == 200, asked.text
    assert asked.json()["conversationId"] is None
    assert asked.json()["turn"]["found"]["answer"] == "In 1904."
    assert UUID(asked.json()["turn"]["id"])
    assert search.calls[0]["session_id"] is None


def test_through_the_real_search(owner, dataset, document, monkeypatch):  # noqa: F811
    """Only the stores and the model are stood in for, and the model takes less than is found."""
    texts = [f"Ship {at} " + "is old " * 200 for at in range(12)]
    prompts = []

    async def retrieve(self, **_):
        return {
            "chunks": [
                SimpleNamespace(
                    id=str(uuid4()), payload={"text": one, "document_id": str(document)}
                )
                for one in texts
            ],
            "chunk_summaries": {},
            "entities": [],
            "facts": [],
        }

    async def answer(text_input, system_prompt, response_model, **_):
        if response_model is not str:
            raise RuntimeError("the analysis of the turn is not what this is about")
        prompts.append(text_input)
        return "All are old."

    monkeypatch.setattr(HybridRetriever, "get_retrieved_objects", retrieve)
    monkeypatch.setattr(LLMGateway, "acreate_structured_output", staticmethod(answer))
    monkeypatch.setattr(
        "cognee.modules.retrieval.utils.fit_context.get_llm_input_room", lambda: 3000
    )
    monkeypatch.setattr(
        "cognee.modules.retrieval.session_aware_completion.update_node_access_timestamps",
        AsyncMock(),
    )
    asked = _ask(owner, dataset, "How old are they?")
    assert asked.status_code == 200, asked.text
    found = asked.json()["turn"]["found"]
    assert found["answer"] == "All are old." and found["partly"]
    used = [one["text"].strip() for one in found["passages"]]
    assert 0 < len(used) < 12
    assert used == [one.strip() for one in texts[: len(used)]]
    [prompt] = prompts
    assert all(one in prompt for one in used) and f"Ship {len(used)} " not in prompt

    begun = asked.json()["conversationId"]
    shown = _ask(owner, dataset, "Show them", "passages", begun).json()["turn"]["found"]
    assert len(shown["passages"]) == 12 and len(prompts) == 1
    read = owner("GET", f"{URL}/{begun}").json()
    assert [one["found"] for one in read["entries"]] == [found, shown]
    assert read["title"] == "How old are they?" and read["dataset"]["id"] == str(dataset)


def test_a_write_kept_by_an_earlier_version_is_shown(client, world, owner, dataset, search):  # noqa: F811
    asked = _ask(owner, dataset).json()
    conversation, turn = asked["conversationId"], asked["turn"]
    source = {"id": str(uuid4()), "name": "Wiki", "image": None}
    # Without the title before, the visibility, and which values are minor.
    shown = {"source": source, "account": None, "whose": "team", "what": "new", "tool": "create"}
    shown |= {"title": "Plan", "place": None, "where": None, "text": "x", "before": None, "at": 0}
    shown["values"] = [{"name": "publish", "value": "True"}]

    async def add():
        async with get_relational_engine().get_async_session() as session:
            session.add(
                McpWrite(
                    id=uuid4(),
                    source_id=uuid4(),
                    credential_id=uuid4(),
                    user_id=world.owner.id,
                    session_id=conversation.split(":", 1)[1],
                    turn_id=turn["id"],
                    dataset_id=dataset,
                    tool="create",
                    arguments={},
                    turn={},
                    shown=shown,
                    state="done",
                    asked_at=datetime.now(timezone.utc),
                )
            )
            await session.commit()

    client.portal.call(add)
    opened = owner("GET", f"{URL}/{conversation}")
    assert opened.status_code == 200, opened.text
    [write] = opened.json()["entries"][0]["writes"]
    assert (write["titleBefore"], write["visibility"]) == (None, None)
    assert write["values"] == [{"name": "publish", "value": "True", "minor": False}]
    assert write["mayApprove"]

    async def only_reads(_):
        return False

    # Somebody may lose the right to approve while it waits.
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(conversations, "may_write_in_team", only_reads)
        opened = owner("GET", f"{URL}/{conversation}").json()
    assert opened["entries"][0]["writes"][0]["mayApprove"] is False


def test_finding_words_in_every_text(owner, dataset, document, monkeypatch):  # noqa: F811
    """Through the real search. Only the graph is stood in for."""
    texts = {
        "both": "The Ida, an old SHIP,\nlies in Bergen.",
        "often": "Ida Ida: a ship. Ship!",
        "one": "Ida ida ida ida.",
        "part": "The Idaho is a flagship.",
    }
    texts |= {f"other{at}": f"Ship {at} is new." for at in range(30)}
    nodes = [
        (id_, {"type": "DocumentChunk", "text": text, "document_id": str(document)})
        for id_, text in texts.items()
    ]

    async def get_filtered_graph_data(*_, **__):
        return nodes, []

    async def engine():
        return SimpleNamespace(get_filtered_graph_data=get_filtered_graph_data)

    monkeypatch.setattr(every_word_retriever, "get_graph_engine", engine)
    monkeypatch.setattr(every_word_retriever, "attach_chunk_conflicts", AsyncMock())

    def find(question, **more):
        asked = _ask(owner, dataset, question, "words", **more)
        assert asked.status_code == 200, asked.text
        found = asked.json()["turn"]["found"]
        opened = owner("GET", f"{URL}/{asked.json()['conversationId']}").json()
        assert [one["found"] for one in opened["entries"]] == [found]
        assert (found["way"], found["answer"], found["partly"]) == ("words", None, False)
        assert "things" not in found and "code" not in found
        assert all(one["document"]["name"] == "ships" for one in found["passages"])
        assert found["total"] >= len(found["passages"])
        totals.append(found["total"])
        return [one["text"] for one in found["passages"]]

    totals = []
    assert find("ship ida") == [texts["often"], texts["both"]]
    assert find('"old ship" ida') == find('"ship, lies in"') == [texts["both"]]
    assert find("ship ida", results=1) == [texts["often"]]
    assert totals == [2, 1, 1, 2]
    assert len(find("new ship")) == 30
    assert find("ida submarine") == find("?!") == []
    assert totals[-2:] == [0, 0]

    # Who may not read the dataset any more is not told how much there is in it.
    asked = _ask(owner, dataset, "ship ida", "words").json()
    monkeypatch.setattr(conversations, "get_permitted_dataset_ids", AsyncMock(return_value=[]))
    [entry] = owner("GET", f"{URL}/{asked['conversationId']}").json()["entries"]
    assert "total" not in entry["found"]


def test_finding_code(owner, dataset, search):  # noqa: F811
    hit = {"id": "f1", "kind": "symbol", "type": "CodeSymbol", "symbol_kind": "function"}
    hit |= {"name": "ships.find_ship", "file": "ships.py", "line": 4, "doc": "Find it.", "score": 2}
    search.objects = {"hits": [hit], "total": 73}
    asked = _ask(owner, dataset, "find_ship", "code", results=3).json()
    assert asked["turn"]["found"] == {
        "way": "code",
        "answer": None,
        "passages": [],
        "partly": False,
        "code": {
            "places": [
                {
                    "id": "f1",
                    "kind": "function",
                    "name": "ships.find_ship",
                    "file": "ships.py",
                    "line": 4,
                    "about": "Find it.",
                }
            ],
            "total": 73,
        },
    }
    [entry] = owner("GET", f"{URL}/{asked['conversationId']}").json()["entries"]
    assert entry["found"] == asked["turn"]["found"]
    assert search.calls[0]["code_query"]["limit"] == 50

    search.error = NoDataError()
    nothing = _ask(owner, dataset, "find_ship", "code").json()["turn"]["found"]
    assert nothing["code"] == {"places": [], "total": 0}


def _asked(person, dataset, after=None):  # noqa: F811
    params = {"after": after} if after else {}
    answer = person("GET", f"/api/v1/datasets/{dataset}/questions", params=params)
    assert answer.status_code == 200, answer.text
    return answer.json()


def test_the_questions_just_answered(client, world, owner, dataset, search, graph):  # noqa: F811
    before = _ask(owner, dataset, "Before?").json()
    start = _asked(owner, dataset)
    assert start["questions"] == []
    assert _asked(owner, dataset, start["now"]) == start

    agent, _ = client.portal.call(create_agent, "helper", world.owner)

    async def add(person, session_id, question, node_ids, about=dataset):
        await get_session_manager(dataset_id=about).add_qa(
            user_id=str(person.id),
            session_id=session_id,
            question=question,
            context="",
            answer="Yes.",
            used_graph_element_ids={"node_ids": node_ids} if node_ids else None,
        )

    first = _ask(owner, dataset, "And now?", conversation=before["conversationId"]).json()
    client.portal.call(add, agent, "cc_1", "Of the agent?", ["piece", "yard", "gone"])
    # Said to an agent, asked of another dataset, and asked by somebody else.
    client.portal.call(add, agent, "cc_1", "Rename the file", None)
    client.portal.call(add, agent, "cc_2", "Elsewhere?", ["ida"], uuid4())
    client.portal.call(add, world.rejected, "cc_3", "Not theirs?", ["ida"])

    news = _asked(owner, dataset, start["now"])
    assert [(one["question"], one["talkId"], one["thingIds"]) for one in news["questions"]] == [
        ("And now?", before["conversationId"], ["ida", "yard"]),
        ("Of the agent?", None, ["yard"]),
    ]
    assert news["questions"][0]["id"] == first["turn"]["id"]
    assert news["questions"][0]["at"] < news["questions"][1]["at"] <= news["now"]

    opened = graph.opened
    assert _asked(owner, dataset, news["now"]) == {"questions": [], "now": news["now"]}
    assert graph.opened == opened
    stranger = _as(client, world.rejected)
    refused = stranger("GET", f"/api/v1/datasets/{dataset}/questions")
    assert refused.status_code in (403, 404)
