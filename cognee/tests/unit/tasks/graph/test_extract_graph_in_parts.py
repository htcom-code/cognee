"""A chunk whose graph answer is cut off for length is extracted in parts."""

import importlib
from itertools import pairwise
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from pydantic import BaseModel

from cognee.infrastructure.llm.exceptions import LLMOutputTruncatedError
from cognee.shared.data_models import Edge, KnowledgeGraph, Node
from cognee.tasks.graph.exceptions import GraphExtractionAnswerTooLongError
from cognee.tasks.graph.extract_graph_in_parts import (
    extract_graph_in_parts,
    merge_graphs,
    split_near_middle,
)

egd_module = importlib.import_module("cognee.tasks.graph.extract_graph_from_data")

TEXT = "Alpha runs the proxy. Beta owns the worker. Gamma reads the queue. Delta writes the log."


def _graph(*names: str) -> KnowledgeGraph:
    nodes = [Node(id=name.lower(), name=name, type="Thing", description=name) for name in names]
    edges = [
        Edge(source_node_id=a.id, target_node_id=b.id, relationship_name="next_to")
        for a, b in pairwise(nodes)
    ]
    return KnowledgeGraph(nodes=nodes, edges=edges)


class _Model:
    """Stands in for the LLM call: its answer is cut off for texts longer than ``room``."""

    def __init__(self, room: int):
        self.room = room
        self.texts: list[str] = []

    async def __call__(self, text: str) -> KnowledgeGraph:
        self.texts.append(text)
        if len(text) > self.room:
            raise LLMOutputTruncatedError("test-model", prompt_tokens=100, completion_tokens=900)
        return _graph(*[word for word in text.replace(".", "").split() if word[0].isupper()])


def _names(graph: KnowledgeGraph) -> list[str]:
    return [node.name for node in graph.nodes]


@pytest.mark.asyncio
async def test_an_answer_that_fits_is_one_call_and_returned_as_it_is():
    whole = _graph("Alpha")
    extract = AsyncMock(return_value=whole)

    assert await extract_graph_in_parts(TEXT, KnowledgeGraph, extract) is whole
    extract.assert_awaited_once_with(TEXT)


@pytest.mark.asyncio
async def test_cut_once_the_two_halves_are_extracted_and_merged():
    model = _Model(room=len(TEXT) - 1)

    graph = await extract_graph_in_parts(TEXT, KnowledgeGraph, model)

    assert model.texts == [
        TEXT,
        "Alpha runs the proxy. Beta owns the worker. ",
        "Gamma reads the queue. Delta writes the log.",
    ]
    assert _names(graph) == ["Alpha", "Beta", "Gamma", "Delta"]
    assert [(e.source_node_id, e.target_node_id) for e in graph.edges] == [
        ("alpha", "beta"),
        ("gamma", "delta"),
    ]


@pytest.mark.asyncio
async def test_cut_at_both_levels_every_quarter_is_extracted():
    model = _Model(room=25)

    graph = await extract_graph_in_parts(TEXT, KnowledgeGraph, model)

    assert len(model.texts) == 7  # the whole, two halves, four quarters
    assert "".join(model.texts[i] for i in (2, 3, 5, 6)) == TEXT
    assert _names(graph) == ["Alpha", "Beta", "Gamma", "Delta"]


@pytest.mark.asyncio
async def test_a_runaway_answer_fails_at_the_floor_and_names_the_cause():
    model = _Model(room=0)

    with pytest.raises(GraphExtractionAnswerTooLongError) as e:
        await extract_graph_in_parts(TEXT, KnowledgeGraph, model, "handbook.md")

    # The whole, the first half, its first quarter: nothing more is generated.
    assert model.texts == [TEXT, TEXT[:44], "Alpha runs the proxy. "]
    assert e.value.message.startswith(
        "The answer of model test-model did not fit while extracting the graph of "
        "document 'handbook.md'."
    )
    assert "900 answer tokens on a prompt of 100 tokens" in e.value.message
    assert "already cut 2 times, down to 22 characters" in e.value.message
    assert "DEFAULT_CHUNK_SIZE" in e.value.remediation
    assert isinstance(e.value.__cause__, LLMOutputTruncatedError)


@pytest.mark.asyncio
async def test_a_custom_graph_model_fails_at_once():
    class Contract(BaseModel):
        parties: list[str]

    model = _Model(room=0)

    with pytest.raises(GraphExtractionAnswerTooLongError) as e:
        await extract_graph_in_parts(TEXT, Contract, model)

    assert model.texts == [TEXT]
    assert "custom model Contract cannot be extracted in parts" in e.value.message


@pytest.mark.asyncio
async def test_a_text_with_no_place_to_cut_fails_at_once():
    model = _Model(room=0)

    with pytest.raises(GraphExtractionAnswerTooLongError) as e:
        await extract_graph_in_parts("oneverylongword", KnowledgeGraph, model)

    assert model.texts == ["oneverylongword"]
    assert "no sentence or line end to cut at" in e.value.message


@pytest.mark.asyncio
async def test_another_error_is_not_caught():
    with pytest.raises(ValueError):
        await extract_graph_in_parts(TEXT, KnowledgeGraph, AsyncMock(side_effect=ValueError("x")))


@pytest.mark.parametrize(
    "text, first",
    [
        ("One. Two. Three. Four.", "One. Two. "),
        ("no punctuation\nsecond line\nthird line\nlast line", "no punctuation\nsecond line\n"),
        # The sentence end nearest the middle is inside a table row: the row is kept whole.
        ("| aaaa | bbbb |\n| cc. dd | ee |\n| i | j |", "| aaaa | bbbb |\n"),
        ("- one\n- two. and more of it here\n- three", "- one\n- two. and more of it here\n"),
        ("1. first. still first, at length\n2. second", "1. first. still first, at length\n"),
        ("First paragraph here.\n\nSecond one.", "First paragraph here.\n\n"),
    ],
)
def test_split_near_middle(text, first):
    parts = split_near_middle(text)

    assert parts == (first, text[len(first) :])


@pytest.mark.parametrize("text", ["", "word", "Only one sentence.", "trailing space only. "])
def test_split_near_middle_without_a_place_to_cut(text):
    assert split_near_middle(text) is None


def test_merge_keeps_two_nodes_that_share_an_id_but_not_a_name():
    first = KnowledgeGraph(
        nodes=[Node(id="n1", name="Alpha", type="T", description="a")],
        edges=[],
    )
    second = KnowledgeGraph(
        nodes=[
            Node(id="n1", name="Gamma", type="T", description="g"),
            Node(id="n2", name="Delta", type="T", description="d"),
        ],
        edges=[Edge(source_node_id="n1", target_node_id="n2", relationship_name="reads")],
    )

    merged = merge_graphs(first, second)

    assert [(node.id, node.name) for node in merged.nodes] == [
        ("n1", "Alpha"),
        ("n1#2", "Gamma"),
        ("n2", "Delta"),
    ]
    assert (merged.edges[0].source_node_id, merged.edges[0].target_node_id) == ("n1#2", "n2")
    assert second.nodes[0].id == "n1"  # the parts are not changed


def test_merge_takes_the_same_entity_once():
    merged = merge_graphs(_graph("Alpha", "Beta"), _graph("Beta", "Gamma"))

    assert _names(merged) == ["Alpha", "Beta", "Gamma"]
    assert len(merged.edges) == 2


@pytest.mark.asyncio
@patch.object(egd_module, "integrate_chunk_graphs", new_callable=AsyncMock)
@patch.object(egd_module, "_temporal_hints_for", new_callable=AsyncMock)
@patch.object(egd_module, "extract_content_graph", new_callable=AsyncMock)
async def test_the_task_makes_today_s_call_for_a_chunk_that_fits(extract, hints, integrate):
    chunk = MagicMock(text=TEXT, id="c1", document_name="handbook.md")
    hints.return_value = [["2026"]]
    extract.return_value = whole = _graph("Alpha")

    await egd_module.extract_graph_from_data([chunk], KnowledgeGraph, custom_prompt="p", a=1)

    extract.assert_awaited_once_with(
        TEXT, KnowledgeGraph, custom_prompt="p", temporal_hints=["2026"], a=1
    )
    assert integrate.await_args.args[1] == [whole]


@pytest.mark.asyncio
@patch.object(egd_module, "integrate_chunk_graphs", new_callable=AsyncMock)
@patch.object(egd_module, "_temporal_hints_for", new_callable=AsyncMock)
async def test_the_task_gives_the_chunk_one_merged_graph(hints, integrate):
    chunk = MagicMock(text=TEXT, id="c1", document_name="handbook.md")
    hints.return_value = [[]]
    model = _Model(room=len(TEXT) - 1)

    async def extract(text, graph_model, **kwargs):
        return await model(text)

    with patch.object(egd_module, "extract_content_graph", extract):
        await egd_module.extract_graph_from_data([chunk], KnowledgeGraph)

    assert integrate.await_args.args[0] == [chunk]
    assert [_names(graph) for graph in integrate.await_args.args[1]] == [
        ["Alpha", "Beta", "Gamma", "Delta"]
    ]
    assert chunk.text == TEXT
