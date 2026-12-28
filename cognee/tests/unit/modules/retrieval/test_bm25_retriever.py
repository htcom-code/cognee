from unittest.mock import AsyncMock, patch

import pytest

from cognee.modules.retrieval.bm25_retriever import BM25ChunksRetriever
from cognee.modules.retrieval.lexical_retriever import tokenize_words


def _patch_graph(corpus: dict[str, str]):
    """Patch the graph engine so the lexical loader sees the given {chunk_id: text} corpus."""
    nodes = [
        (chunk_id, {"id": chunk_id, "type": "DocumentChunk", "text": text})
        for chunk_id, text in corpus.items()
    ]
    engine = AsyncMock()
    engine.get_filtered_graph_data = AsyncMock(return_value=(nodes, {}))
    return patch(
        "cognee.modules.retrieval.lexical_retriever.get_graph_engine",
        AsyncMock(return_value=engine),
    )


@pytest.mark.asyncio
async def test_payloads_carry_id_when_graph_node_payload_omits_it():
    # Some graph adapters (e.g. kuzu) omit "id" from node payloads; the loader must
    # backfill it from the node id so chunks can be matched across retrieval channels.
    nodes = [("chunk_a", {"type": "DocumentChunk", "text": "alpha project"})]
    engine = AsyncMock()
    engine.get_filtered_graph_data = AsyncMock(return_value=(nodes, {}))
    retriever = BM25ChunksRetriever(top_k=1, with_scores=True)

    with patch(
        "cognee.modules.retrieval.lexical_retriever.get_graph_engine",
        AsyncMock(return_value=engine),
    ):
        results = await retriever.get_retrieved_objects("project")

    assert results[0][0]["id"] == "chunk_a"


@pytest.mark.asyncio
async def test_term_frequency_orders_results():
    corpus = {
        "chunk_a": "alpha alpha alpha project",
        "chunk_b": "alpha project project project",
        "chunk_c": "beta gamma delta",
    }
    retriever = BM25ChunksRetriever(top_k=3, with_scores=True)

    with _patch_graph(corpus):
        results = await retriever.get_retrieved_objects("project")

    ranked_ids = [payload["id"] for payload, _ in results]
    # chunk_c shares no term with the query, so it is no result.
    assert ranked_ids == ["chunk_b", "chunk_a"]


@pytest.mark.asyncio
async def test_rare_term_beats_common_term():
    corpus = {
        "chunk_a": "status project common",
        "chunk_b": "status common common",
        "chunk_c": "status common raremarker",
    }
    retriever = BM25ChunksRetriever(top_k=3, with_scores=True)

    with _patch_graph(corpus):
        results = await retriever.get_retrieved_objects("status raremarker")

    ranked_ids = [payload["id"] for payload, _ in results]
    # "status" is in every chunk (low IDF); "raremarker" is unique and drives the top result.
    assert ranked_ids[0] == "chunk_c"


@pytest.mark.asyncio
async def test_empty_query_returns_empty_list():
    corpus = {"chunk_a": "alpha beta", "chunk_b": "gamma delta"}
    retriever = BM25ChunksRetriever(top_k=3)

    with _patch_graph(corpus):
        results = await retriever.get_retrieved_objects("   ")

    assert results == []


@pytest.mark.asyncio
async def test_stop_words_filtered_by_default():
    # "the" is a default stop word: it is dropped from both query and corpus, so a
    # query of only stop words yields no usable tokens and returns nothing.
    corpus = {"chunk_a": "the the the", "chunk_b": "the project"}
    retriever = BM25ChunksRetriever(top_k=3)

    with _patch_graph(corpus):
        results = await retriever.get_retrieved_objects("the")

    assert results == []


@pytest.mark.asyncio
async def test_stop_words_can_be_disabled():
    corpus = {"chunk_a": "the the the", "chunk_b": "the project"}
    retriever = BM25ChunksRetriever(top_k=3, stop_words=[])

    with _patch_graph(corpus):
        results = await retriever.get_retrieved_objects("the")

    # With filtering disabled, "the" is a real term and both chunks are scorable.
    assert len(results) == 2


@pytest.mark.asyncio
async def test_no_match_query_returns_nothing():
    corpus = {"chunk_a": "alpha beta", "chunk_b": "gamma delta"}
    retriever = BM25ChunksRetriever(top_k=3, with_scores=True)

    with _patch_graph(corpus):
        results = await retriever.get_retrieved_objects("zzz")

    assert results == []


@pytest.mark.parametrize("query", ["민서윤", "민서윤은", "팀장 민서윤"])
@pytest.mark.asyncio
async def test_a_korean_name_is_found_with_another_particle_or_none(query):
    corpus = {
        "rooms": "예약은 총무팀 배이든이 관리한다.",
        "leave": "신청은 사흘 전까지 팀장 민서윤에게 한다.",
        "travel": "영수증은 재무팀 유선재에게 낸다.",
    }
    retriever = BM25ChunksRetriever(top_k=1)

    with _patch_graph(corpus):
        results = await retriever.get_retrieved_objects(query)

    assert [payload["id"] for payload in results] == ["leave"]


@pytest.mark.parametrize(
    ("text", "tokens"),
    [
        ("Cognee를 v1.6 으로", ["cognee", "를", "v1", "6", "으로"]),
        ("東京都 で", ["東京", "京都", "で"]),
        ("naïve _id", ["naïve", "_id"]),
    ],
)
def test_only_cjk_words_are_split_into_pairs(text, tokens):
    assert tokenize_words(text) == tokens
