"""What was found is cut to what the model can take, whole pieces and the best ones first."""

import importlib
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

from cognee.infrastructure.llm.exceptions import LLMInputTooLongError
from cognee.modules.recall.methods.normalize_search_payload import normalize_search_payload
from cognee.modules.retrieval.completion_retriever import CompletionRetriever
from cognee.modules.retrieval.hybrid.results import count_pieces, keep_pieces
from cognee.modules.retrieval.hybrid_retriever import HybridRetriever
from cognee.modules.retrieval.session_aware_completion import run_sequential_session_turn
from cognee.modules.retrieval.utils.completion import SessionPrompt
from cognee.modules.retrieval.utils.fit_context import (
    ContextUsed,
    fit_context,
    make_answer_prompts,
)
from cognee.modules.search.models.SearchResultPayload import SearchResultPayload
from cognee.modules.search.types import SearchType

search = importlib.import_module("cognee.modules.search.methods.search")

FIT = "cognee.modules.retrieval.utils.fit_context.get_llm_input_room"


async def _join(pieces):
    return "\n".join(pieces)


def _prompts(context):
    return context, ""


@pytest.mark.asyncio
@pytest.mark.parametrize("room, used", [(None, 10), (1000, 10), (39, 10), (38, 9), (3, 1)])
async def test_the_first_pieces_that_fit_are_kept(room, used):
    # Each piece is three tokens, with the line break between two of them four.
    pieces = [f"p{at} x" for at in range(10)]
    with patch(FIT, return_value=room):
        kept, context = await fit_context(
            CompletionRetriever(), pieces, render=_join, prompts=_prompts
        )
    assert kept == pieces[:used]
    assert context == "\n".join(pieces[:used])


@pytest.mark.asyncio
async def test_a_question_that_leaves_no_room_is_an_error():
    retriever = CompletionRetriever()
    prompts = make_answer_prompts(retriever, "why " * 500, SessionPrompt())
    with patch(FIT, return_value=400), pytest.raises(LLMInputTooLongError) as error:
        await fit_context(retriever, ["a", "b"], render=_join, prompts=prompts)
    assert error.value.error_code == "input_too_long"


@pytest.mark.asyncio
async def test_the_conversation_takes_room_too():
    retriever = CompletionRetriever()
    pieces = [f"piece {at}" for at in range(200)]
    used = []
    for history in ("", "old words " * 100):
        prompts = make_answer_prompts(retriever, "why?", SessionPrompt(history=history))
        with patch(FIT, return_value=900):
            kept, _ = await fit_context(retriever, pieces, render=_join, prompts=prompts)
        used.append(len(kept))
    assert 0 < used[1] < used[0] < 200


def test_hybrid_pieces_are_taken_in_turn():
    found = {
        "chunks": ["c1", "c2", "c3"],
        "chunk_summaries": {"c1": "s"},
        "entities": ["e1"],
        "facts": ["f1", "f2"],
    }
    assert count_pieces(found) == 6
    kept = keep_pieces(found, 4)
    assert (kept["chunks"], kept["entities"], kept["facts"]) == (["c1", "c2"], ["e1"], ["f1"])
    assert keep_pieces(found, 6) == found
    assert HybridRetriever().count_context_pieces(found) == 6


@pytest.mark.asyncio
async def test_a_search_answers_from_a_part_and_says_so():
    retriever = CompletionRetriever()
    chunks = [SimpleNamespace(id=str(at), payload={"text": "word " * 50}) for at in range(20)]
    retriever.get_retrieved_objects = AsyncMock(return_value=chunks)
    retriever.get_completion_from_context = AsyncMock(return_value=["an answer"])
    module = "cognee.modules.retrieval.session_aware_completion"
    with (
        patch(FIT, return_value=600),
        patch(f"{module}.load_read_only_session_prompt", AsyncMock(return_value=SessionPrompt())),
        patch(f"{module}.update_node_access_timestamps", AsyncMock()),
    ):
        kept, context, answer = await run_sequential_session_turn(
            retriever,
            raw_query="why?",
        )
    assert answer == ["an answer"]
    assert 0 < len(kept) < 20
    assert context.count("word") == 50 * len(kept)
    assert retriever.context_used == ContextUsed(len(kept), 20)
    sent = retriever.get_completion_from_context.call_args.kwargs
    assert sent["context"] == context and sent["retrieved_objects"] == kept


@pytest.mark.parametrize("used", [None, ContextUsed(3, 9)])
def test_recall_says_it_only_when_it_was_so(used):
    payload = SearchResultPayload(
        search_type=SearchType.RAG_COMPLETION, completion=["yes"], context_used=used
    )
    metadata = normalize_search_payload(payload)[0].metadata
    if used is None:
        assert "context_used" not in metadata
    else:
        assert metadata["context_used"] == {"used": 3, "found": 9}


@pytest.mark.parametrize("verbose", [False, True])
@pytest.mark.parametrize("access_control", [False, True])
def test_search_says_it_beside_the_result(monkeypatch, verbose, access_control):
    monkeypatch.setattr(search, "backend_access_control_enabled", lambda: access_control)
    whole, part = (
        SearchResultPayload(
            search_type=SearchType.RAG_COMPLETION, completion=["yes"], context_used=used
        )
        for used in (None, ContextUsed(3, 9))
    )
    results = search._backwards_compatible_search_results([whole, part], verbose=verbose)
    if verbose or access_control:
        assert "context_used" not in results[0]
        assert results[1]["context_used"] == {"used": 3, "found": 9}
    else:
        # Bare results have no place for it.
        assert results == [["yes"], ["yes"]]
