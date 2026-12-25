"""EMBEDDING_ARGS: what the operator adds to every embed request of the Ollama provider.

Only the HTTP boundary (``aiohttp.ClientSession.post``) is replaced, so the request the
engine really builds is what is checked.
"""

import json
from unittest.mock import patch

import aiohttp
import pytest

from cognee.exceptions import CogneeConfigurationError
from cognee.infrastructure.databases.vector.embeddings.config import EmbeddingConfig
from cognee.infrastructure.databases.vector.embeddings.get_embedding_engine import (
    create_embedding_engine,
)
from cognee.infrastructure.databases.vector.embeddings.OllamaEmbeddingEngine import (
    OllamaEmbeddingEngine,
)

PINNED_ON_GPU = {"keep_alive": -1, "options": {"num_gpu": 99}}


class _WordTokenizer:
    special_tokens = 0

    def count_tokens(self, text):
        return len(text.split())


class _Response:
    status = 200

    async def json(self):
        return {"embeddings": [[1.0, 0.0]], "prompt_eval_count": 1}

    async def text(self):
        return ""

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc_info):
        return False


async def _sent_by(monkeypatch, engine):
    sent = []

    def post(self, url, *, json, **kwargs):
        sent.append(json)
        return _Response()

    monkeypatch.setenv("MOCK_EMBEDDING", "false")
    monkeypatch.setattr(aiohttp.ClientSession, "post", post)
    await engine.embed_text(["hello"])
    return sent[0]


def _engine(**arguments):
    with patch.object(OllamaEmbeddingEngine, "get_tokenizer", return_value=_WordTokenizer()):
        return OllamaEmbeddingEngine(model="embeddinggemma", dimensions=2, **arguments)


@pytest.mark.asyncio
async def test_request_carries_the_configured_fields(monkeypatch):
    sent = await _sent_by(monkeypatch, _engine(request_args=PINNED_ON_GPU))

    assert sent == {
        "keep_alive": -1,
        "options": {"num_gpu": 99},
        "model": "embeddinggemma",
        "input": ["hello"],
        "dimensions": 2,
        "truncate": False,
    }


@pytest.mark.asyncio
async def test_request_is_as_before_when_nothing_is_configured(monkeypatch):
    sent = await _sent_by(monkeypatch, _engine())

    assert sent == {
        "model": "embeddinggemma",
        "input": ["hello"],
        "dimensions": 2,
        "truncate": False,
    }


@pytest.mark.asyncio
async def test_the_requests_own_fields_win(monkeypatch):
    sent = await _sent_by(
        monkeypatch, _engine(request_args={"model": "another", "truncate": True, "keep_alive": 0})
    )

    assert (sent["model"], sent["truncate"], sent["keep_alive"]) == ("embeddinggemma", False, 0)


def _create(provider, model, embedding_args):
    return create_embedding_engine(
        provider, model, 2, None, None, None, None, 36, None, None, None, None, None, embedding_args
    )


def test_factory_hands_the_setting_to_the_ollama_engine():
    with patch.object(OllamaEmbeddingEngine, "get_tokenizer", return_value=_WordTokenizer()):
        engine = _create("ollama", "embeddinggemma", json.dumps(PINNED_ON_GPU, sort_keys=True))

    assert engine.request_args == PINNED_ON_GPU


@pytest.mark.parametrize(
    ("provider", "model"),
    [("fastembed", "BAAI/bge-small-en-v1.5"), ("openai", "openai/text-embedding-3-small")],
)
def test_setting_on_a_provider_that_does_not_read_it_is_a_configuration_error(provider, model):
    with pytest.raises(CogneeConfigurationError, match="EMBEDDING_ARGS"):
        _create(provider, model, json.dumps(PINNED_ON_GPU))


def test_setting_is_read_as_json_and_a_blank_one_is_unset(monkeypatch):
    monkeypatch.setenv("EMBEDDING_PROVIDER", "ollama")
    monkeypatch.setenv("EMBEDDING_MODEL", "embeddinggemma")
    monkeypatch.setenv("EMBEDDING_DIMENSIONS", "2")

    monkeypatch.setenv("EMBEDDING_ARGS", json.dumps(PINNED_ON_GPU))
    assert EmbeddingConfig().embedding_args == PINNED_ON_GPU

    monkeypatch.setenv("EMBEDDING_ARGS", "")
    assert EmbeddingConfig().embedding_args is None

    monkeypatch.delenv("EMBEDDING_ARGS")
    assert EmbeddingConfig().embedding_args is None
