"""Days that are too long for the model are read in parts, and nothing of them is left out."""

from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

from cognee.modules.retrieval.hybrid import long_periods
from cognee.modules.retrieval.hybrid.context import format_hybrid_context
from cognee.modules.retrieval.hybrid.long_periods import condense_long_periods
from cognee.modules.retrieval.utils.conflict_context import PASSAGE_HEADER_KEY
from cognee.modules.retrieval.utils.results import LEADING_KEY


def _passage(name, text, **extra):
    return {"id": name + text, "text": text, PASSAGE_HEADER_KEY: name, **extra}


DAYS = [
    _passage(f"2026-08-0{day}", f"word{day}{part} " * 60, **{LEADING_KEY: True})
    for day in (3, 4)
    for part in range(4)
]
OTHER = _passage("2026-09-01", "other")
FOUND = {"chunks": [*DAYS, OTHER], "chunk_summaries": {}, "entities": [], "facts": []}


def _answers(make, needs_everything=True):
    def answer(text_input, response_model, **_):
        if response_model is str:
            return make(text_input)
        return response_model(needs_everything=needs_everything)

    model = AsyncMock(side_effect=answer)
    return patch.object(long_periods.LLMGateway, "acreate_structured_output", model)


async def _condense(query, found, fits):
    """The last passage is the nearest to every question."""

    async def score_by_ids(collection, ids, _vector):
        if collection == "TextSummary_text":
            return []
        return [SimpleNamespace(id=one, score=1 / (at + 1)) for at, one in enumerate(ids)]

    vector = SimpleNamespace(
        score_by_ids=score_by_ids,
        embedding_engine=None,
        has_collection=AsyncMock(return_value=False),
    )
    with (
        patch.object(long_periods, "engine_supports_id_scoring", return_value=True),
        patch.object(long_periods, "embed_queries", AsyncMock(return_value=[[0.1]])),
    ):
        return await condense_long_periods(query, found, fits, SimpleNamespace(vector=vector))


def _fits(limit):
    async def fits(objects):
        return len(format_hybrid_context("", objects)) <= limit

    return fits


@pytest.mark.asyncio
async def test_days_that_fit_are_given_as_they_are():
    with _answers(lambda _: "note") as model:
        assert await _condense("8월 3~4일", FOUND, _fits(10_000)) is FOUND

    model.assert_not_awaited()


@pytest.mark.asyncio
async def test_a_question_without_days_asks_neither_the_model_nor_the_stores():
    found = {**FOUND, "chunks": [OTHER]}
    with _answers(lambda _: "note") as model:
        assert await condense_long_periods("how old?", found, _fits(0), None) is found

    model.assert_not_awaited()


@pytest.mark.asyncio
async def test_every_passage_is_read_and_the_notes_take_their_place():
    with (
        _answers(lambda text: f"[part] {text.count('source: ')} passages") as model,
        patch.object(long_periods, "get_answer_room", return_value=700),
    ):
        noted = await _condense("8월 3~4일", FOUND, _fits(600))

    asked = "".join(call.kwargs["text_input"] for call in model.await_args_list[1:])
    assert model.await_count > 2
    assert all(asked.count(passage["text"].strip()) == 1 for passage in DAYS)
    context = format_hybrid_context("", noted)
    assert noted["chunks"] == FOUND["chunks"]
    assert "[part]" in context and "word" not in context
    assert "source: 2026-09-01\nother" in context


@pytest.mark.asyncio
async def test_notes_that_are_too_long_are_noted_again():
    def note(text):
        return "long note " * 30 if "word" in text else "short"

    with _answers(note), patch.object(long_periods, "get_answer_room", return_value=700):
        noted = await _condense("8월 3~4일", FOUND, _fits(200))

    assert set(noted["notes"]) == {"short"}


@pytest.mark.asyncio
async def test_says_so_when_the_days_have_nothing_on_the_question():
    with (
        _answers(lambda _: "NONE"),
        patch.object(long_periods, "get_answer_room", return_value=700),
    ):
        noted = await _condense("8월 3~4일에 배포했나?", FOUND, _fits(600))

    assert noted["notes"] == []
    assert "Nothing in them bears on the question." in format_hybrid_context("", noted)


@pytest.mark.asyncio
async def test_without_asked_days_nothing_is_noted():
    found = {**FOUND, "chunks": [OTHER]}

    assert await _condense("8월 3일", found, _fits(0)) is found


@pytest.mark.asyncio
async def test_a_question_about_one_matter_gets_the_nearest_passages_first():
    with _answers(lambda _: "note", needs_everything=False) as model:
        found = await _condense("8월 3~4일에 난 오류의 원인은?", FOUND, _fits(600))

    assert model.await_count == 1
    assert found["chunks"] == [*reversed(DAYS), OTHER]
    assert "notes" not in found
