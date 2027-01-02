"""A question that names a day reads the documents named after that day first."""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from cognee.modules.retrieval.hybrid.candidates import HybridCandidates
from cognee.modules.retrieval.hybrid.merge import merge_hybrid_results
from cognee.modules.retrieval.hybrid.named_days import find_chunks_of_named_days
from cognee.modules.retrieval.hybrid.results import keep_pieces
from cognee.modules.retrieval.hybrid_retriever import HybridRetriever
from cognee.modules.retrieval.utils.conflict_context import (
    PASSAGE_HEADER_KEY,
    public_chunk_payload,
)

CHUNKS = ("DocumentChunk_text",)


def _engine(documents: dict[str, list[str]]):
    """Documents by name, each with the texts of its chunks; chunk ids are ``<name>/<place>``."""
    texts = {
        f"{name}/{at}": text for name, all_ in documents.items() for at, text in enumerate(all_)
    }

    async def neighborhood(ids, depth=1, edge_types=None):
        found = [chunk for chunk in reversed(texts) if chunk.split("/")[0] in ids]
        nodes = [(chunk, {"chunk_index": int(chunk.split("/")[1])}) for chunk in found]
        return nodes, [(chunk, chunk.split("/")[0], "is_part_of", {}) for chunk in found]

    async def retrieve(_collection, ids):
        return [
            SimpleNamespace(
                id=one, payload={"id": one, "text": texts[one], "belongs_to_set": [one[:4]]}
            )
            for one in ids
        ]

    graph = MagicMock()
    graph.is_empty = AsyncMock(return_value=False)
    graph.get_filtered_graph_data = AsyncMock(
        return_value=([(name, {"name": name}) for name in documents], [])
    )
    graph.get_neighborhood = AsyncMock(side_effect=neighborhood)
    return SimpleNamespace(graph=graph, vector=SimpleNamespace(retrieve=retrieve))


NOTES = {
    "2025-08-27": ["old"],
    "2026-08-27": ["first", "second", "third"],
    "2026-08-28": ["other, mentions 2026-08-27"],
}


async def _ids(query, engine, node_name=None):
    chunks = await find_chunks_of_named_days(query, engine, CHUNKS, node_name, "OR")
    return [chunk.id for chunk in chunks], chunks


@pytest.mark.asyncio
async def test_finds_the_document_of_the_day_in_reading_order_and_names_it():
    ids, chunks = await _ids("2026년 8월 27일에 무슨 일을 했나?", _engine(NOTES))

    assert ids == ["2026-08-27/0", "2026-08-27/1", "2026-08-27/2"]
    assert {chunk.payload[PASSAGE_HEADER_KEY] for chunk in chunks} == {"2026-08-27"}
    assert set(public_chunk_payload(chunks[0])) == {"id", "text", "belongs_to_set"}


@pytest.mark.asyncio
async def test_the_day_is_the_last_to_be_left_out():
    _, day = await _ids("2026-08-27", _engine(NOTES))
    other = [{"id": "x"}, {"id": "y"}]
    found = {"chunks": [*day, *other], "entities": other, "facts": other}

    assert keep_pieces(found, 2) == {"chunks": day[:2], "entities": [], "facts": []}
    assert keep_pieces(found, 5) == {"chunks": day, "entities": other[:1], "facts": other[:1]}


@pytest.mark.asyncio
async def test_without_a_year_the_newest_document_comes_first():
    ids, _ = await _ids("8월 27일 작업", _engine(NOTES))

    assert ids == ["2026-08-27/0", "2026-08-27/1", "2026-08-27/2", "2025-08-27/0"]


@pytest.mark.asyncio
async def test_keeps_to_the_node_set_that_was_asked_for():
    ids, _ = await _ids("8월 27일 작업", _engine(NOTES), node_name=["2025"])

    assert ids == ["2025-08-27/0"]


@pytest.mark.asyncio
async def test_a_question_without_a_day_reads_nothing():
    engine = _engine(NOTES)

    assert (await _ids("전표가 안 보인 원인은?", engine))[0] == []
    engine.graph.get_filtered_graph_data.assert_not_awaited()


@pytest.mark.asyncio
async def test_a_day_no_document_is_named_after_finds_nothing():
    engine = _engine(NOTES)

    assert (await _ids("2026-01-01", engine))[0] == []
    engine.graph.get_neighborhood.assert_not_awaited()


def test_the_leading_chunks_stay_in_front_of_what_a_rerank_puts_first():
    found = HybridCandidates(chunks=[{"id": "a"}, {"id": "b"}, {"id": "day"}])
    led = found.lead_with([{"id": "day", "text": "whole"}, {"id": "day2"}])

    shown = led.prioritize({"b"}, set()).finalize(chunks_limit=1, entities_limit=1)["chunks"]

    assert shown == [{"id": "day", "text": "whole"}, {"id": "day2"}, {"id": "b"}]


@pytest.mark.asyncio
async def test_finds_every_day_of_a_stretch_in_order():
    ids, _ = await _ids("2026년 8월에 한 일", _engine(NOTES))

    assert ids == ["2026-08-27/0", "2026-08-27/1", "2026-08-27/2", "2026-08-28/0"]


def test_no_limit_cuts_the_days_that_were_asked_for():
    day = [{"id": f"day{at}"} for at in range(9)]
    found = HybridCandidates(chunks=[{"id": "a"}, {"id": "b"}]).lead_with(day)

    shown = found.finalize(chunks_limit=1, entities_limit=1)["chunks"]

    assert shown == [*day, {"id": "a"}]


def test_a_follow_up_keeps_all_days_that_it_asks_for():
    day = [{"id": f"day{at}", "_leading": True} for at in range(4)]
    asked = {"chunks": [*day, {"id": "a"}, {"id": "b"}]}
    limits = {"chunks_limit": 2, "entities_limit": 2, "facts_limit": 2}

    merged = merge_hybrid_results(asked, {"chunks": [{"id": "day1"}, {"id": "c"}]}, **limits)

    assert [chunk["id"] for chunk in merged["chunks"]] == ["day0", "day1", "day2", "day3", "a", "b"]


def test_every_passage_names_its_document_and_when_it_is_from():
    def other(**extra):
        return {"id": "x", "text": "other", "document_name": "2026-08-28", **extra}

    def header(found):
        shown = found.finalize(chunks_limit=5, entities_limit=1)["chunks"]
        return shown[-1].get(PASSAGE_HEADER_KEY)

    day = [{"id": "day", PASSAGE_HEADER_KEY: "2026-08-27"}]
    dated = other(**{PASSAGE_HEADER_KEY: "2026-08-28 (2026)"})

    assert header(HybridCandidates(chunks=[other()]).lead_with(day)) == "2026-08-28"
    assert header(HybridCandidates().lead_with(day).extend([other()])) == "2026-08-28"
    assert header(HybridCandidates(chunks=[dated]).lead_with(day)) == "2026-08-28 (2026)"
    assert header(HybridCandidates(chunks=[other()])) == "2026-08-28"
    undated = other(document_name="README", created_at=1798754199269)
    assert header(HybridCandidates(chunks=[undated])) == "README (added 2026-12-31)"


@pytest.mark.asyncio
async def test_hybrid_gives_the_model_the_document_of_the_day_first():
    engine = _engine(NOTES)
    similar = SimpleNamespace(
        id="x", payload={"id": "x", "text": "similar", "document_name": "2026-08-28"}
    )
    module = "cognee.modules.retrieval.hybrid_retriever"
    engine.vector.has_collection = AsyncMock(return_value=False)
    engine.vector.embedding_engine = MagicMock()
    retriever = HybridRetriever(chunks_top_k=1)
    with (
        patch(f"{module}.get_unified_engine", AsyncMock(return_value=engine)),
        patch(f"{module}.embed_queries", AsyncMock(return_value=[[0.1]])),
        patch(f"{module}.ground", AsyncMock(return_value=[])),
        patch(f"{module}.load_preference_weights", AsyncMock(return_value={})),
        patch(f"{module}.attach_chunk_conflicts", AsyncMock()),
        patch(
            f"{module}.retrieve_hybrid_chunks",
            AsyncMock(return_value={"chunks": [similar], "chunk_summaries": {}}),
        ),
        patch.object(
            HybridRetriever,
            "_retrieve_entities_and_facts",
            AsyncMock(return_value=([], HybridCandidates().fact_candidates)),
        ),
    ):
        found = await retriever.get_retrieved_objects(query="2026-08-27에 한 작업을 알려줘")
        context = await retriever.get_context_from_objects(
            query="2026-08-27에 한 작업을 알려줘", retrieved_objects=found
        )

    assert [chunk.id for chunk in found["chunks"]] == [
        "2026-08-27/0",
        "2026-08-27/1",
        "2026-08-27/2",
        "x",
    ]
    assert "source: 2026-08-27\nsecond" in context
    assert "source: 2026-08-28\nsimilar" in context
