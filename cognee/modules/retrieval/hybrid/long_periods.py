"""Answer from the documents of the asked days when the model cannot take them at once.

A week of daily notes is several times what a local model takes, and leaving out the end would
answer for the first days only. What to do depends on the question, which the model is asked:

- "What was done last week?" needs all of them. They are read in parts: the model writes down
  what each part has for the question, and the answer is given from these notes, for one model
  call more for each part.
- "What was the cause of the fault in July?" stands in a few places. The passages nearest to
  the question go first, and as many are given as the model can take.
"""

import asyncio
from collections.abc import Awaitable, Callable
from typing import Any

from pydantic import BaseModel

from cognee.infrastructure.databases.vector.embeddings.EmbeddingGateway import embed_queries
from cognee.infrastructure.llm.LLMGateway import LLMGateway
from cognee.infrastructure.llm.pipeline_stage import pipeline_stage
from cognee.infrastructure.llm.prompts import read_query_prompt
from cognee.infrastructure.llm.utils import estimate_tokens
from cognee.modules.retrieval.hybrid.asked_periods import (
    describe_relative_periods,
    without_periods,
)
from cognee.modules.retrieval.hybrid.chunks import chunk_collections, dlt_rows_indexed
from cognee.modules.retrieval.hybrid.context import NOTES, format_passage
from cognee.modules.retrieval.hybrid.pairs import summary_id_for_chunk
from cognee.modules.retrieval.hybrid.ranking import reciprocal_rank
from cognee.modules.retrieval.hybrid.results import empty_hybrid_result
from cognee.modules.retrieval.utils.completion import build_completion_prompts
from cognee.modules.retrieval.utils.fit_context import get_answer_room
from cognee.modules.retrieval.utils.node_edge_vector_search import engine_supports_id_scoring
from cognee.modules.retrieval.utils.results import LEADING_KEY, payload, result_id
from cognee.shared.logging_utils import get_logger

logger = get_logger("long_periods")

_NOTHING = "NONE"


class _PeriodQuestion(BaseModel):
    needs_everything: bool


async def condense_long_periods(
    query: str,
    retrieved: dict,
    fits: Callable[[dict], Awaitable[bool]],
    unified_engine: Any,
) -> dict:
    """``retrieved`` such that the model can answer from it, if the asked days are too long.

    ``fits`` tells whether the model can take what it is given. Where notes stand in for the
    passages, these stay in the result, so that the references name them; the context shows
    the notes instead of them.
    """
    leading = [chunk for chunk in retrieved.get("chunks") or [] if payload(chunk).get(LEADING_KEY)]
    alone = {**empty_hybrid_result(), "chunks": leading}
    if not leading or await fits(alone):
        return retrieved
    vector_engine = unified_engine.vector
    if engine_supports_id_scoring(vector_engine) and not await _needs_everything(query):
        others = [chunk for chunk in retrieved["chunks"] if not payload(chunk).get(LEADING_KEY)]
        nearest = await _nearest_first(query, leading, vector_engine)
        return {**retrieved, "chunks": nearest + others}

    texts = [text for text in map(format_passage, leading) if text]
    while True:
        parts = _split(query, texts)
        notes = [
            note for note in await asyncio.gather(*(_take_notes(query, p) for p in parts)) if note
        ]
        logger.info("Read %d passages of the asked days in %d parts.", len(leading), len(parts))
        if await fits({**alone, NOTES: notes}) or _size(notes) >= _size(texts):
            return {**retrieved, NOTES: notes}
        texts = notes


async def _needs_everything(query: str) -> bool:
    with pipeline_stage("query"):
        question = await LLMGateway.acreate_structured_output(
            text_input=query,
            system_prompt=read_query_prompt("period_question_system.txt"),
            response_model=_PeriodQuestion,
        )
    return question.needs_everything


async def _nearest_first(query: str, chunks: list, vector_engine: Any) -> list:
    """``chunks`` by how near they and their summaries are to ``query``, as in hybrid search."""
    (vector,) = await embed_queries(
        vector_engine.embedding_engine, [without_periods(query) or query]
    )
    ids = [chunk_id for chunk_id in map(result_id, chunks) if chunk_id]
    summaries = {
        summary_id: chunk_id for chunk_id in ids if (summary_id := summary_id_for_chunk(chunk_id))
    }
    by_text = [
        scored
        for collection in chunk_collections(await dlt_rows_indexed(vector_engine))
        for scored in await vector_engine.score_by_ids(collection, ids, vector)
    ]
    by_summary = await vector_engine.score_by_ids("TextSummary_text", list(summaries), vector)
    points: dict[str | None, float] = {}
    for scores, chunk_of in ((by_text, {}), (by_summary, summaries)):
        for rank, scored in enumerate(sorted(scores, key=lambda scored: scored.score)):
            chunk_id = chunk_of.get(str(scored.id), str(scored.id))
            points[chunk_id] = points.get(chunk_id, 0) + reciprocal_rank(rank, len(chunks))
    return sorted(chunks, key=lambda chunk: -points.get(result_id(chunk), 0))


def _size(texts: list[str]) -> int:
    return sum(map(estimate_tokens, texts))


def _prompts(query: str, texts: list[str]) -> tuple[str, str]:
    days = describe_relative_periods(query)
    return build_completion_prompts(
        query=query,
        context="\n---\n".join([days, *texts] if days else texts),
        user_prompt_path="notes_for_question.txt",
        system_prompt_path="notes_for_question_system.txt",
    )


def _split(query: str, texts: list[str]) -> list[list[str]]:
    """``texts`` in as few parts as the model can take, each in the given order."""
    room = get_answer_room()
    parts: list[list[str]] = [[]]
    for text in texts:
        if parts[-1] and _size([*_prompts(query, [*parts[-1], text])]) > room:
            parts.append([])
        parts[-1].append(text)
    return parts


async def _take_notes(query: str, texts: list[str]) -> str:
    user_prompt, system_prompt = _prompts(query, texts)
    with pipeline_stage("query"):
        note = await LLMGateway.acreate_structured_output(
            text_input=user_prompt, system_prompt=system_prompt, response_model=str
        )
    note = note.strip()
    return "" if note.strip("`. ") == _NOTHING else note
