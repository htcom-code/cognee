"""An answer that repeats itself without end is asked for once more with that said, then split."""

import json
from unittest.mock import AsyncMock, MagicMock, patch

import litellm
import pytest
from pydantic import BaseModel

from cognee.infrastructure.llm.exceptions import LLMOutputRepeatedError
from cognee.infrastructure.llm.retry_config import should_retry_llm_exception
from cognee.infrastructure.llm.structured_output_framework.litellm_native.native_adapter import (
    NativeLiteLLMAdapter,
)
from cognee.shared.data_models import KnowledgeGraph
from cognee.tasks.graph.extract_graph_in_parts import extract_graph_in_parts

SAID = "repeated itself without end"


class _Graph(BaseModel):
    nodes: list[str]


def _reply(content: str) -> MagicMock:
    response = MagicMock()
    response.choices = [MagicMock(finish_reason="stop")]
    response.choices[0].message.content = content
    return response


def _repeated() -> Exception:
    return litellm.exceptions.APIConnectionError(
        message='Ollama_chatException - {"error":"prediction aborted, token repeat limit reached"}',
        llm_provider="ollama_chat",
        model="qwen",
    )


def _ask(model: type[BaseModel] = _Graph, text: str = "Alice met Bob."):
    adapter = NativeLiteLLMAdapter(
        api_key="test-key", model="ollama_chat/qwen", max_completion_tokens=4096
    )
    return adapter.acreate_structured_output(text, "Extract.", model)


def _questions(acompletion: AsyncMock) -> list[str]:
    return [call.kwargs["messages"][1]["content"] for call in acompletion.call_args_list]


@pytest.mark.asyncio
async def test_the_model_is_told_that_it_repeated_itself():
    acompletion = AsyncMock(side_effect=[_repeated(), _reply(json.dumps({"nodes": ["Alice"]}))])

    with patch("litellm.acompletion", acompletion):
        result = await _ask()

    assert result.nodes == ["Alice"]
    first, second = _questions(acompletion)
    assert first == "Alice met Bob."
    assert second.startswith(first) and SAID in second


@pytest.mark.asyncio
async def test_the_second_time_it_leaves_and_is_not_asked_again():
    """Through the public method, whose retry rule would repeat a retryable error for 240 s."""
    error = _repeated()
    acompletion = AsyncMock(side_effect=[_repeated(), error])

    with patch("litellm.acompletion", acompletion), pytest.raises(LLMOutputRepeatedError) as e:
        await _ask()

    assert acompletion.call_count == 2
    assert e.value.__cause__ is error
    assert "repeated itself" in e.value.message and "ran out of room" not in str(e.value)
    assert should_retry_llm_exception(e.value) is False


@pytest.mark.asyncio
async def test_an_invalid_answer_after_it_is_still_corrected():
    acompletion = AsyncMock(
        side_effect=[_repeated(), _reply("not json"), _reply(json.dumps({"nodes": ["A"]}))]
    )

    with patch("litellm.acompletion", acompletion):
        assert (await _ask()).nodes == ["A"]

    assert "failed validation" in _questions(acompletion)[2]


@pytest.mark.asyncio
async def test_another_error_of_the_server_is_not_taken_for_it():
    """It goes to the retry rule at once, with the question unchanged."""
    gone = litellm.exceptions.NotFoundError("no such model", model="qwen", llm_provider="ollama")
    acompletion = AsyncMock(side_effect=gone)

    with patch("litellm.acompletion", acompletion), pytest.raises(litellm.NotFoundError):
        await _ask()

    assert acompletion.call_count == 1


@pytest.mark.asyncio
async def test_a_text_that_repeats_twice_is_extracted_in_parts():
    text = "Alice met Bob. Carol met Dave."
    empty = _reply(json.dumps({"nodes": [], "edges": []}))
    acompletion = AsyncMock(side_effect=[_repeated(), _repeated(), empty, empty])

    with patch("litellm.acompletion", acompletion):
        graph = await extract_graph_in_parts(
            text, KnowledgeGraph, lambda part: _ask(KnowledgeGraph, part)
        )

    assert graph.nodes == []
    assert "".join(_questions(acompletion)[2:]) == text
