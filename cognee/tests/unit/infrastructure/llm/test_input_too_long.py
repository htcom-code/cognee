"""A request that the model cannot take is refused at once, and how much it can take is known."""

from unittest.mock import AsyncMock, patch

import litellm
import pytest
from pydantic import BaseModel

from cognee.infrastructure.llm.config import LLMConfig
from cognee.infrastructure.llm.exceptions import LLMInputTooLongError, raise_if_input_too_long
from cognee.infrastructure.llm.LLMGateway import LLMGateway
from cognee.infrastructure.llm.retry_config import should_retry_llm_exception
from cognee.infrastructure.llm.utils import (
    estimate_tokens,
    get_llm_context_size,
    get_llm_input_room,
)

OLLAMA = (
    'OllamaException - {"error":"the prompt is longer than the context length currently '
    'available to the model"}'
)


class _Answer(BaseModel):
    text: str


def _refusals():
    return [
        litellm.exceptions.BadRequestError(OLLAMA, model="m", llm_provider="ollama_chat"),
        litellm.exceptions.APIConnectionError(OLLAMA, model="m", llm_provider="ollama_chat"),
        litellm.exceptions.ContextWindowExceededError("too big", model="m", llm_provider="openai"),
    ]


def _config(**values) -> LLMConfig:
    config = LLMConfig(
        llm_api_key="k",
        llm_provider="ollama",
        llm_model="ollama_chat/m",
        llm_endpoint="http://localhost:1",
    )
    for name, value in values.items():
        setattr(config, name, value)
    return config


@pytest.fixture
def active(monkeypatch):
    def use(config):
        from cognee.context_global_variables import llm_config

        monkeypatch.setattr("cognee.infrastructure.llm.config.get_llm_config", lambda: config)
        llm_config.set(None)
        return config

    return use


@pytest.mark.asyncio
@pytest.mark.parametrize("refusal", _refusals(), ids=lambda one: type(one).__name__)
@pytest.mark.parametrize("response_model", [str, _Answer])
async def test_it_is_asked_once_and_says_why(refusal, response_model, active):
    active(_config())
    completion = AsyncMock(side_effect=refusal)
    with patch("litellm.acompletion", completion), pytest.raises(LLMInputTooLongError) as error:
        await LLMGateway.acreate_structured_output("long", "Answer.", response_model)
    assert completion.call_count == 1
    assert (error.value.error_code, error.value.status_code) == ("input_too_long", 422)


def test_other_errors_stay_what_they_are():
    other = litellm.exceptions.APIConnectionError("down", model="m", llm_provider="ollama_chat")
    raise_if_input_too_long(other)
    assert should_retry_llm_exception(other)
    wrapped = RuntimeError("gave up")
    wrapped.__cause__ = _refusals()[0]
    assert not should_retry_llm_exception(wrapped)


def test_the_size_is_what_is_sent_or_known():
    assert get_llm_context_size(_config(llm_args={"num_ctx": 16384})) == 16384
    assert get_llm_context_size(_config(llm_args={"extra_body": {"num_ctx": 4096}})) == 4096
    # Ollama decides, and nobody here knows what.
    assert get_llm_context_size(_config(llm_args=None)) is None
    assert (
        get_llm_context_size(_config(structured_output_framework="instructor", ollama_num_ctx=3000))
        == 3000
    )
    assert get_llm_context_size(_config(llm_provider="custom", llm_model="openai/none")) is None
    known = get_llm_context_size(_config(llm_provider="openai", llm_model="openai/gpt-4o"))
    assert known == 128000


def test_there_stays_room_for_the_answer(active):
    active(_config(llm_args={"num_ctx": 16000}))
    assert get_llm_input_room() == 12000
    active(_config(llm_args={"num_ctx": 16000, "max_tokens": 1000}))
    assert get_llm_input_room() == 15000
    active(_config(llm_args={"num_ctx": 16000, "num_predict": -1}))
    assert get_llm_input_room() == 12000
    active(_config(llm_args=None))
    assert get_llm_input_room() is None


def test_tokens_are_rather_counted_too_high():
    assert estimate_tokens("") == 0
    assert estimate_tokens("The house, 1904\n") == 1 + 2 + 1 + 4 + 1
    assert estimate_tokens("마감일은 3월") == 6
