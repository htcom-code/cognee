"""An answer cut off for length is recognised and never asked for again."""

import json
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from pydantic import BaseModel, ValidationError

from cognee.infrastructure.llm.exceptions import LLMOutputTruncatedError
from cognee.infrastructure.llm.retry_config import should_retry_llm_exception
from cognee.infrastructure.llm.structured_output_framework.litellm_native import native_adapter
from cognee.infrastructure.llm.structured_output_framework.litellm_native.native_adapter import (
    NativeLiteLLMAdapter,
)


class _Graph(BaseModel):
    nodes: list[str]


class _Summary(BaseModel):
    summary: str


def _reply(content: str, finish_reason: str = "stop") -> MagicMock:
    response = MagicMock()
    response.choices = [MagicMock(finish_reason=finish_reason)]
    response.choices[0].message.content = content
    response.usage.prompt_tokens = 4144
    response.usage.completion_tokens = 12240
    return response


def _adapter(model: str) -> NativeLiteLLMAdapter:
    return NativeLiteLLMAdapter(api_key="test-key", model=model, max_completion_tokens=4096)


@pytest.fixture(autouse=True)
def _clean_demotions():
    native_adapter.clear_nonstrict_demotions()
    yield
    native_adapter.clear_nonstrict_demotions()


@pytest.mark.asyncio
# gpt-5-mini takes the schema-native path, ollama/llama3 the prompted-JSON path.
@pytest.mark.parametrize("model", ["openai/gpt-5-mini", "ollama/llama3"])
@pytest.mark.parametrize("response_model", [_Graph, _Summary])
async def test_a_cut_answer_is_asked_for_once(model, response_model):
    """Through the public method, whose retry rule would repeat a retryable error for 240 s."""
    acompletion = AsyncMock(return_value=_reply('{"nodes": ["Alice", "Bo', "length"))

    with patch("litellm.acompletion", acompletion), pytest.raises(LLMOutputTruncatedError) as e:
        await _adapter(model).acreate_structured_output(
            "Alice met Bob.", "Extract.", response_model
        )

    assert acompletion.call_count == 1
    assert e.value.prompt_tokens == 4144
    assert e.value.completion_tokens == 12240
    assert f"{model} ran out of room" in e.value.message
    assert isinstance(e.value.__cause__, ValidationError)


@pytest.mark.asyncio
async def test_a_complete_answer_that_ended_for_length_is_returned():
    acompletion = AsyncMock(return_value=_reply('{"nodes": ["Alice"]}', "length"))

    with patch("litellm.acompletion", acompletion):
        result = await _adapter("ollama/llama3").acreate_structured_output("x", "Extract.", _Graph)

    assert result.nodes == ["Alice"]
    assert acompletion.call_count == 1


@pytest.mark.asyncio
async def test_an_invalid_answer_that_was_not_cut_is_still_corrected():
    """As before: the error goes back to the model, which then answers."""
    acompletion = AsyncMock(side_effect=[_reply("not json"), _reply(json.dumps({"nodes": ["A"]}))])

    with patch("litellm.acompletion", acompletion):
        result = await _adapter("ollama/llama3").acreate_structured_output("x", "Extract.", _Graph)

    assert result.nodes == ["A"]
    assert "failed validation" in acompletion.call_args_list[1].kwargs["messages"][1]["content"]


def test_the_retry_rule_of_every_adapter_does_not_repeat_it():
    assert should_retry_llm_exception(LLMOutputTruncatedError("m")) is False
