"""Audio and image transcription on the litellm_native path.

Only the litellm network boundary (``atranscription`` / ``acompletion``) is mocked, so the
adapter's real request construction — file handling, MIME detection, message assembly,
kwarg passthrough — is exercised. Also pins that ``LLMGateway`` routes both entry points
to the native client when ``litellm_native`` is configured and to the legacy client
otherwise.
"""

import importlib
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from cognee.infrastructure.llm.structured_output_framework.litellm_native.native_adapter import (
    NativeLiteLLMAdapter,
)
from cognee.infrastructure.llm.types import TranscriptionReturnType

TEST_DATA = Path(__file__).parents[3] / "test_data"
AUDIO = TEST_DATA / "text_to_speech.mp3"
IMAGE = TEST_DATA / "revenue_table.png"


def _adapter(**overrides) -> NativeLiteLLMAdapter:
    params = {
        "api_key": "test-key",
        "model": "openai/gpt-5-mini",
        "max_completion_tokens": 1024,
        "endpoint": "https://example.test/v1",
        "api_version": "2024-01-01",
        "transcription_model": "whisper-1",
    }
    params.update(overrides)
    return NativeLiteLLMAdapter(**params)


def _content_part(kwargs, part_type):
    parts = kwargs["messages"][0]["content"]
    return next(part for part in parts if part["type"] == part_type)


# ---- create_transcript ----


@pytest.mark.asyncio
async def test_create_transcript_uses_litellm_atranscription_and_passes_kwargs():
    response = SimpleNamespace(text="hello world", segments=[{"start": 0.0, "text": "hello"}])
    fake = AsyncMock(return_value=response)

    with patch("litellm.atranscription", fake):
        result = await _adapter().create_transcript(
            str(AUDIO), response_format="verbose_json", timestamp_granularities=["segment"]
        )

    kwargs = fake.call_args.kwargs
    assert kwargs["model"] == "whisper-1"
    assert kwargs["api_key"] == "test-key"
    assert kwargs["api_base"] == "https://example.test/v1"
    assert kwargs["api_version"] == "2024-01-01"
    assert kwargs["response_format"] == "verbose_json"
    assert kwargs["timestamp_granularities"] == ["segment"]
    assert hasattr(kwargs["file"], "read")

    assert isinstance(result, TranscriptionReturnType)
    assert result.text == "hello world"
    assert result.payload is response  # the video loader reads segments off the payload


@pytest.mark.asyncio
async def test_create_transcript_defaults_transcription_model_to_chat_model():
    fake = AsyncMock(return_value=SimpleNamespace(text="x"))

    with patch("litellm.atranscription", fake):
        await _adapter(transcription_model=None).create_transcript(str(AUDIO))

    assert fake.call_args.kwargs["model"] == "openai/gpt-5-mini"


@pytest.mark.asyncio
async def test_create_transcript_rejects_response_without_text():
    fake = AsyncMock(return_value=SimpleNamespace())

    with patch("litellm.atranscription", fake), pytest.raises(ValueError, match="No text"):
        await _adapter().create_transcript.retry_with(stop=lambda _: True)(_adapter(), str(AUDIO))


# ---- transcribe_image ----


@pytest.mark.asyncio
async def test_transcribe_image_builds_multimodal_request():
    response = SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content="ok"))])
    fake = AsyncMock(return_value=response)

    with patch("litellm.acompletion", fake):
        result = await _adapter().transcribe_image(
            str(IMAGE), prompt="EXTRACT ENTITIES", max_completion_tokens=777, reasoning_effort="low"
        )

    kwargs = fake.call_args.kwargs
    assert kwargs["model"] == "openai/gpt-5-mini"
    assert _content_part(kwargs, "text")["text"] == "EXTRACT ENTITIES"
    assert _content_part(kwargs, "image_url")["image_url"]["url"].startswith(
        "data:image/png;base64,"
    )
    assert kwargs["max_completion_tokens"] == 777
    assert kwargs["reasoning_effort"] == "low"
    assert kwargs["drop_params"] is True
    # Loaders read the caption off the raw ModelResponse.
    assert result.choices[0].message.content == "ok"


@pytest.mark.asyncio
async def test_transcribe_image_defaults_are_backwards_compatible():
    fake = AsyncMock(
        return_value=SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=""))])
    )

    with patch("litellm.acompletion", fake):
        await _adapter().transcribe_image(str(IMAGE))

    kwargs = fake.call_args.kwargs
    assert _content_part(kwargs, "text")["text"] == "What's in this image?"
    assert kwargs["max_completion_tokens"] == 300


@pytest.mark.asyncio
async def test_transcribe_image_uses_image_transcribe_model_when_set():
    """A base model with no vision capability is why this setting exists."""
    fake = AsyncMock(
        return_value=SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=""))])
    )

    with patch("litellm.acompletion", fake):
        await _adapter(image_transcribe_model="openai/gpt-4o").transcribe_image(str(IMAGE))

    assert fake.call_args.kwargs["model"] == "openai/gpt-4o"


@pytest.mark.asyncio
async def test_transcribe_image_falls_back_to_chat_model_when_unset():
    """Unset must keep today's behaviour: images ride the chat model."""
    fake = AsyncMock(
        return_value=SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=""))])
    )

    with patch("litellm.acompletion", fake):
        await _adapter(image_transcribe_model=None).transcribe_image(str(IMAGE))

    assert fake.call_args.kwargs["model"] == "openai/gpt-5-mini"


@pytest.mark.asyncio
async def test_image_and_audio_models_are_independent():
    """The two transcription entry points must not share one setting."""
    adapter = _adapter(transcription_model="whisper-1", image_transcribe_model="openai/gpt-4o")
    audio = AsyncMock(return_value=SimpleNamespace(text="x"))
    image = AsyncMock(
        return_value=SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=""))])
    )

    with patch("litellm.atranscription", audio), patch("litellm.acompletion", image):
        await adapter.create_transcript(str(AUDIO))
        await adapter.transcribe_image(str(IMAGE))

    assert audio.call_args.kwargs["model"] == "whisper-1"
    assert image.call_args.kwargs["model"] == "openai/gpt-4o"


@pytest.mark.asyncio
async def test_transcribe_image_rejects_non_image_mime(tmp_path):
    not_an_image = tmp_path / "notes.txt"
    not_an_image.write_bytes(b"plain text")
    fake = AsyncMock()

    with patch("litellm.acompletion", fake), pytest.raises(ValueError, match="MIME type"):
        await _adapter().transcribe_image.retry_with(stop=lambda _: True)(
            _adapter(), str(not_an_image)
        )

    fake.assert_not_called()


# ---- the model's own arguments ----

LOCAL_ARGS = {"num_ctx": 16384, "think": False, "temperature": 0, "keep_alive": "30m"}


def _completion(content="ok"):
    message = SimpleNamespace(content=content)
    return SimpleNamespace(choices=[SimpleNamespace(message=message, finish_reason="stop")])


@pytest.mark.asyncio
async def test_picture_call_sends_the_same_model_arguments_as_a_text_call():
    """Without them a local server loads the model again under other settings."""
    adapter = _adapter(llm_args=LOCAL_ARGS)
    fake = AsyncMock(return_value=_completion())

    with patch("litellm.acompletion", fake):
        await adapter.acreate_structured_output("question", "system", str)
        await adapter.transcribe_image(str(IMAGE), reasoning_effort="low")

    text_call, picture_call = (call.kwargs for call in fake.call_args_list)
    assert {key: picture_call[key] for key in LOCAL_ARGS} == LOCAL_ARGS
    assert {key: text_call[key] for key in LOCAL_ARGS} == LOCAL_ARGS
    # What the picture needs comes on top.
    assert picture_call["max_completion_tokens"] == 300
    assert picture_call["reasoning_effort"] == "low"


@pytest.mark.asyncio
async def test_picture_settings_win_over_the_models_arguments():
    adapter = _adapter(llm_args={"max_completion_tokens": 16384, "num_ctx": 16384})
    fake = AsyncMock(return_value=_completion())

    with patch("litellm.acompletion", fake):
        await adapter.transcribe_image(str(IMAGE), max_completion_tokens=777)

    assert fake.call_args.kwargs["max_completion_tokens"] == 777
    assert fake.call_args.kwargs["num_ctx"] == 16384


@pytest.mark.asyncio
async def test_a_model_set_apart_for_pictures_does_not_get_the_chat_models_arguments():
    adapter = _adapter(llm_args=LOCAL_ARGS, image_transcribe_model="ollama_chat/llava")
    fake = AsyncMock(return_value=_completion())

    with patch("litellm.acompletion", fake):
        await adapter.transcribe_image(str(IMAGE))

    assert not set(LOCAL_ARGS) & set(fake.call_args.kwargs)


# ---- acreate_response ----


@pytest.mark.asyncio
async def test_response_goes_to_the_configured_model_with_its_arguments():
    adapter = _adapter(
        model="ollama_chat/qwen", endpoint="http://ollama:11434", llm_args=LOCAL_ARGS
    )
    fake = AsyncMock(return_value=SimpleNamespace(model_dump=lambda: {"output": []}))
    tools = [{"type": "function", "name": "search"}]

    with patch("litellm.aresponses", fake):
        result = await adapter.acreate_response("hello", tools=tools, temperature=0.5)

    kwargs = fake.call_args.kwargs
    assert result == {"output": []}
    assert (kwargs["model"], kwargs["api_base"], kwargs["api_key"]) == (
        "ollama_chat/qwen",
        "http://ollama:11434",
        "test-key",
    )
    assert (kwargs["input"], kwargs["tools"]) == ("hello", tools)
    assert (kwargs["num_ctx"], kwargs["think"], kwargs["keep_alive"]) == (16384, False, "30m")
    # The request's own temperature replaces the server's.
    assert kwargs["temperature"] == 0.5


# ---- factory wiring ----


def test_get_native_client_passes_transcription_model():
    native_factory = importlib.import_module(
        "cognee.infrastructure.llm.structured_output_framework.litellm_native.get_native_client"
    )
    config = SimpleNamespace(
        llm_api_key="test-key",
        llm_provider="openai",
        llm_azure_use_managed_identity=False,
        llm_model="gpt-5-mini",
        llm_max_completion_tokens=4096,
        llm_endpoint="",
        llm_api_version=None,
        fallback_model="",
        fallback_api_key="",
        fallback_endpoint="",
        llm_args={},
        transcription_model="whisper-1",
        image_transcribe_model="",
    )

    with patch.object(native_factory, "get_llm_context_config", return_value=config):
        client = native_factory.get_native_client()

    assert client.transcription_model == "whisper-1"


def test_get_native_client_passes_image_transcribe_model():
    native_factory = importlib.import_module(
        "cognee.infrastructure.llm.structured_output_framework.litellm_native.get_native_client"
    )
    config = SimpleNamespace(
        llm_api_key="test-key",
        llm_provider="openai",
        llm_azure_use_managed_identity=False,
        llm_model="gpt-5-mini",
        llm_max_completion_tokens=4096,
        llm_endpoint="",
        llm_api_version=None,
        fallback_model="",
        fallback_api_key="",
        fallback_endpoint="",
        llm_args={},
        transcription_model="whisper-1",
        image_transcribe_model="gpt-4o",
    )

    with patch.object(native_factory, "get_llm_context_config", return_value=config):
        client = native_factory.get_native_client()

    assert client.image_transcribe_model == "gpt-4o"


def test_get_native_client_leaves_image_model_on_the_chat_model_when_unset():
    native_factory = importlib.import_module(
        "cognee.infrastructure.llm.structured_output_framework.litellm_native.get_native_client"
    )
    config = SimpleNamespace(
        llm_api_key="test-key",
        llm_provider="openai",
        llm_azure_use_managed_identity=False,
        llm_model="gpt-5-mini",
        llm_max_completion_tokens=4096,
        llm_endpoint="",
        llm_api_version=None,
        fallback_model="",
        fallback_api_key="",
        fallback_endpoint="",
        llm_args={},
        transcription_model="whisper-1",
        image_transcribe_model="",
    )

    with patch.object(native_factory, "get_llm_context_config", return_value=config):
        client = native_factory.get_native_client()

    assert client.image_transcribe_model == client.model


# ---- LLMGateway routing ----


def _gateway_and_factories():
    gateway = importlib.import_module("cognee.infrastructure.llm.LLMGateway")
    native_factory = importlib.import_module(
        "cognee.infrastructure.llm.structured_output_framework.litellm_native.get_native_client"
    )
    legacy_factory = importlib.import_module(
        "cognee.infrastructure.llm.structured_output_framework.litellm_instructor.llm.get_llm_client"
    )
    return gateway, native_factory, legacy_factory


@pytest.mark.asyncio
@pytest.mark.parametrize("method", ["create_transcript", "transcribe_image"])
async def test_gateway_routes_transcription_to_native_client(method):
    gateway, native_factory, legacy_factory = _gateway_and_factories()
    native_client = MagicMock()
    setattr(native_client, method, AsyncMock(return_value="native"))
    legacy = MagicMock(name="legacy get_llm_client")
    config = SimpleNamespace(structured_output_framework="litellm_native")

    with (
        patch.object(gateway, "get_llm_config", return_value=config),
        patch.object(native_factory, "get_native_client", return_value=native_client),
        patch.object(legacy_factory, "get_llm_client", legacy),
    ):
        result = await getattr(gateway.LLMGateway, method)("some/file.bin")

    assert result == "native"
    legacy.assert_not_called()


@pytest.mark.asyncio
async def test_gateway_keeps_legacy_client_for_the_instructor_framework():
    # BAML is routed to the native client too (test_instructor_optional.py): only the
    # instructor framework builds the legacy client, which needs the optional package.
    gateway, native_factory, legacy_factory = _gateway_and_factories()
    legacy_client = MagicMock()
    legacy_client.create_transcript = AsyncMock(return_value="legacy")
    native = MagicMock(name="get_native_client")
    config = SimpleNamespace(structured_output_framework="instructor")

    with (
        patch.object(gateway, "get_llm_config", return_value=config),
        patch.object(native_factory, "get_native_client", native),
        patch.object(legacy_factory, "get_llm_client", return_value=legacy_client),
    ):
        result = await gateway.LLMGateway.create_transcript("some/file.mp3")

    assert result == "legacy"
    native.assert_not_called()


# ---- what the gateway makes of a provider's refusal ----


def _not_found():
    import httpx
    import litellm

    return litellm.exceptions.NotFoundError(
        message="OpenAIException - Error code: 404",
        model="whisper-1",
        llm_provider="openai",
        response=httpx.Response(404, request=httpx.Request("POST", "http://ollama:11434")),
    )


@pytest.mark.asyncio
async def test_transcript_from_a_provider_without_the_model_says_speech_is_not_configured():
    from cognee.infrastructure.llm.exceptions import SpeechRecognitionNotConfiguredError

    gateway, native_factory, _ = _gateway_and_factories()
    client = MagicMock()
    client.create_transcript = AsyncMock(side_effect=_not_found())
    config = SimpleNamespace(
        structured_output_framework="litellm_native",
        transcription_model="whisper-1",
        llm_provider="ollama",
        team_id=None,
    )

    with (
        patch.object(gateway, "get_llm_config", return_value=config),
        patch.object(gateway, "get_server_llm_config", return_value=config),
        patch.object(native_factory, "get_native_client", return_value=client),
        pytest.raises(SpeechRecognitionNotConfiguredError) as raised,
    ):
        await gateway.LLMGateway.create_transcript("/tmp/audio.mp3")

    assert raised.value.status_code == 422
    assert raised.value.message == (
        "Speech recognition is not configured on this server: the LLM provider 'ollama' has "
        "no transcription model 'whisper-1'. Audio and video files cannot be added until it is."
    )
    assert "TRANSCRIPTION_MODEL" in raised.value.remediation


@pytest.mark.asyncio
async def test_other_transcript_errors_are_not_renamed():
    gateway, native_factory, _ = _gateway_and_factories()
    client = MagicMock()
    client.create_transcript = AsyncMock(side_effect=ValueError("Transcription failed."))
    config = SimpleNamespace(structured_output_framework="litellm_native")

    with (
        patch.object(gateway, "get_llm_config", return_value=config),
        patch.object(gateway, "get_server_llm_config", return_value=config),
        patch.object(native_factory, "get_native_client", return_value=client),
        pytest.raises(ValueError, match="Transcription failed"),
    ):
        await gateway.LLMGateway.create_transcript("/tmp/audio.mp3")


@pytest.mark.asyncio
async def test_gateway_response_uses_the_servers_model_whatever_a_team_chose():
    from cognee.context_global_variables import llm_config as llm_config_ctx

    gateway, native_factory, _ = _gateway_and_factories()
    server = SimpleNamespace(llm_model="ollama_chat/qwen", team_id=None)
    seen = []

    def native_client():
        seen.append(llm_config_ctx.get())
        client = MagicMock()
        client.acreate_response = AsyncMock(return_value={"output": []})
        return client

    token = llm_config_ctx.set(SimpleNamespace(llm_model="a-team-choice", team_id="team"))
    try:
        with (
            patch.object(gateway, "get_server_llm_config", return_value=server),
            patch.object(native_factory, "get_native_client", native_client),
        ):
            result = await gateway.LLMGateway.create_response("hello", tools=[])
        assert llm_config_ctx.get().llm_model == "a-team-choice"
    finally:
        llm_config_ctx.reset(token)

    assert result == {"output": []}
    assert seen == [server]


@pytest.mark.asyncio
async def test_gateway_response_names_the_model_that_refused():
    from cognee.infrastructure.llm.exceptions import ResponsesRequestRefusedError

    gateway, native_factory, _ = _gateway_and_factories()
    client = MagicMock()
    client.acreate_response = AsyncMock(side_effect=_not_found())
    server = SimpleNamespace(llm_model="ollama_chat/qwen", team_id=None)

    with (
        patch.object(gateway, "get_server_llm_config", return_value=server),
        patch.object(native_factory, "get_native_client", return_value=client),
        pytest.raises(ResponsesRequestRefusedError) as raised,
    ):
        await gateway.LLMGateway.create_response("hello")

    assert raised.value.status_code == 502
    assert "'ollama_chat/qwen'" in raised.value.message
    assert "404" in raised.value.message
