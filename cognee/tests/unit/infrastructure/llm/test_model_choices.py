"""``LLM_MODEL_CHOICES``, and the config a team's choice results in."""

import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from cognee.context_global_variables import llm_config as llm_config_ctx
from cognee.infrastructure.llm.config import (
    get_llm_config,
    get_llm_context_config,
    get_server_llm_config,
)
from cognee.infrastructure.llm.exceptions import LLMModelChoiceUnavailableError
from cognee.infrastructure.llm.LLMGateway import LLMGateway
from cognee.infrastructure.llm.model_choices import build_team_llm_config, get_llm_model_choices
from cognee.infrastructure.llm.pipeline_stage import pipeline_stage
from cognee.infrastructure.llm.structured_output_framework.litellm_native.get_native_client import (
    get_native_client,
)

TEAM = uuid4()
LOCAL = {
    "id": "local",
    "label": "Local",
    "provider": "ollama",
    "model": "llama3.1:8b",
    "endpoint": "http://models.test:11434",
    "api_key": "local-key",
}
CLOUD = {
    "id": "cloud",
    "label": "Cloud",
    "provider": "anthropic",
    "model": "claude-haiku",
    "api_key": "cloud-key",
}


@pytest.fixture(autouse=True)
def _server(monkeypatch):
    for name, value in {
        "LLM_PROVIDER": "openai",
        "LLM_MODEL": "openai/server",
        "LLM_API_KEY": "server-key",
        "LLM_ENDPOINT": "http://server.test",
        "LLM_QUERY_MODEL": "openai/server-query",
        "FALLBACK_MODEL": "openai/other",
        "FALLBACK_API_KEY": "fallback-key",
    }.items():
        monkeypatch.setenv(name, value)
    _offer(monkeypatch, LOCAL, CLOUD)
    get_llm_config.cache_clear()
    yield
    get_llm_config.cache_clear()


def _offer(monkeypatch, *entries):
    monkeypatch.setenv("LLM_MODEL_CHOICES", json.dumps(entries))


@pytest.fixture
def choose():
    tokens = []

    def _choose(**choice):
        config = build_team_llm_config(TEAM, choice.get("analysis"), choice.get("answers"))
        tokens.append(llm_config_ctx.set(config))

    yield _choose
    for token in reversed(tokens):
        llm_config_ctx.reset(token)


def _used(stage=None):
    if stage is None:
        client = get_native_client()
    else:
        with pipeline_stage(stage):
            client = get_native_client()
    return client.model.split("/")[-1], client.endpoint, client.api_key


SERVER = ("server", "http://server.test", "server-key")
SERVER_QUERY = ("server-query", "http://server.test", "server-key")
LOCAL_USED = ("llama3.1:8b", LOCAL["endpoint"], "local-key")


@pytest.mark.parametrize("value", ["", "  ", "[]"])
def test_an_empty_setting_offers_nothing(monkeypatch, value):
    monkeypatch.setenv("LLM_MODEL_CHOICES", value)
    assert get_llm_model_choices() == {}


def test_analysis_leaves_answers_with_the_server(choose):
    choose(analysis="local")
    assert _used("extraction") == _used("summarization") == LOCAL_USED
    assert _used("query") == SERVER_QUERY
    assert _used() == SERVER


def test_answers_cover_the_calls_outside_a_stage_and_beat_the_query_setting(choose):
    choose(answers="local")
    assert _used("query") == _used() == LOCAL_USED
    assert _used("extraction") == _used("summarization") == SERVER


def test_a_choice_takes_nothing_from_the_server(choose):
    choose(answers="cloud")
    client = get_native_client()
    # No endpoint in the entry: the provider's own, never the server's with this key.
    assert (client.endpoint, client.api_key) == (None, "cloud-key")
    assert (client.fallback_model, client.fallback_api_key) == (None, None)


def test_a_local_choice_gets_the_defaults_of_a_local_model(choose):
    choose(analysis="local")
    with pipeline_stage("extraction"):
        config = get_llm_context_config()
    assert config.llm_args["temperature"] == 0.0
    assert config.llm_rate_limit_requests == 10


def test_the_arguments_of_an_entry_are_its_own(choose, monkeypatch):
    monkeypatch.setenv("LLM_ARGS", '{"server_only": 1}')
    get_llm_config.cache_clear()
    _offer(monkeypatch, {**LOCAL, "args": {"num_ctx": 16384, "think": False}}, CLOUD)
    choose(analysis="local", answers="cloud")
    with pipeline_stage("extraction"):
        assert get_native_client().llm_args == {
            "num_ctx": 16384,
            "think": False,
            "temperature": 0.0,
        }
    assert "server_only" not in get_native_client().llm_args
    assert "num_ctx" not in get_native_client().llm_args
    assert get_llm_config().llm_args["server_only"] == 1


def test_chunks_are_sized_by_the_model_that_reads_them(choose, monkeypatch):
    from cognee.infrastructure.llm.utils import get_max_chunk_tokens

    engine = SimpleNamespace(embedding_engine=SimpleNamespace(max_completion_tokens=100_000))
    monkeypatch.setattr(
        "cognee.infrastructure.databases.vector.get_vector_engine_async",
        AsyncMock(return_value=engine),
    )
    monkeypatch.setattr(
        "cognee.infrastructure.databases.vector.embeddings.input_limit.resolve_input_limit",
        AsyncMock(),
    )
    _offer(monkeypatch, {**LOCAL, "args": {"num_ctx": 3000}}, CLOUD)
    as_today = asyncio.run(get_max_chunk_tokens())

    choose(analysis="local")
    assert asyncio.run(get_max_chunk_tokens()) == 1500
    choose(answers="local")
    assert asyncio.run(get_max_chunk_tokens()) == as_today > 1500


def test_embeddings_audio_and_pictures_stay_with_the_server(choose):
    choose(analysis="local", answers="local")
    assert get_server_llm_config() is get_llm_config()
    client = LLMGateway._transcription_client()
    assert (client.endpoint, client.api_key) == SERVER[1:]
    assert _used() == LOCAL_USED


def test_a_removed_choice_fails_instead_of_using_another_model(choose, monkeypatch):
    def never(*args, **kwargs):
        raise AssertionError("no client may be made")

    _offer(monkeypatch, CLOUD)
    choose(analysis="local")
    monkeypatch.setattr(
        "cognee.infrastructure.llm.structured_output_framework.litellm_native."
        "get_native_client.get_native_client",
        never,
    )
    with pipeline_stage("extraction"), pytest.raises(LLMModelChoiceUnavailableError, match="local"):
        LLMGateway.acreate_structured_output("secret", "prompt", str)
    # Also when the operator removed the whole variable.
    monkeypatch.delenv("LLM_MODEL_CHOICES")
    choose(analysis="local")
    with pipeline_stage("extraction"), pytest.raises(LLMModelChoiceUnavailableError):
        LLMGateway.acreate_structured_output("secret", "prompt", str)


@pytest.mark.parametrize(
    ("value", "problem"),
    [
        ('[{"api_key": "sk-secret"', "not valid JSON"),
        (json.dumps([{**CLOUD, "provider": "sk-secret"}]), "provider"),
        (json.dumps([{**CLOUD, "api_key": ""}]), "api_key is required"),
        (json.dumps([{**CLOUD, "endpont": "sk-secret"}]), "endpont"),
        (json.dumps([CLOUD, CLOUD]), "same id twice"),
        (json.dumps({"api_key": "sk-secret"}), "list"),
    ],
)
def test_a_bad_setting_is_explained_without_quoting_it(monkeypatch, value, problem):
    monkeypatch.setenv("LLM_MODEL_CHOICES", value)
    with pytest.raises(ValueError, match=problem) as error:
        get_llm_model_choices()
    assert "sk-secret" not in str(error.value)
    assert "cloud-key" not in str(error.value)
