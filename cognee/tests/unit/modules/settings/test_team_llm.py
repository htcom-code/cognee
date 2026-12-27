"""The models a team chose reach its requests and its datasets, and no other team's."""

import asyncio
import json
import pathlib
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

import cognee
from cognee.context_global_variables import llm_config as llm_config_ctx
from cognee.context_global_variables import set_database_global_context_variables
from cognee.infrastructure.llm.config import get_llm_config, get_llm_context_config
from cognee.infrastructure.llm.exceptions import LLMModelChoiceUnavailableError
from cognee.modules.data.methods import create_authorized_dataset
from cognee.modules.settings.team_llm import TeamLlmChoice, get_team_llm_config, set_team_llm_choice
from cognee.modules.users.methods import create_user, get_user
from cognee.modules.users.tenants.methods import create_tenant

_SYSTEM_ROOT = str(pathlib.Path(__file__).resolve().parents[3] / ".cognee_system" / "test_team_llm")
CHOICES = [
    {"id": name, "label": name, "provider": "custom", "model": f"openai/{name}", "api_key": "k-1"}
    for name in ("one", "two")
]


@pytest.fixture(autouse=True, scope="module")
def _isolated_db():
    from cognee.infrastructure.databases.relational import get_relational_engine
    from cognee.infrastructure.databases.relational.create_relational_engine import (
        create_relational_engine,
    )

    cognee.config.system_root_directory(_SYSTEM_ROOT)
    create_relational_engine.cache_clear()

    async def _create():
        await get_relational_engine().delete_database()
        await get_relational_engine().create_database()

    asyncio.run(_create())
    create_relational_engine.cache_clear()


@pytest.fixture(autouse=True)
def _choices(monkeypatch):
    monkeypatch.setenv("LLM_MODEL_CHOICES", json.dumps(CHOICES))
    monkeypatch.setenv("ENABLE_BACKEND_ACCESS_CONTROL", "true")


async def _make_team(analysis=None, answers=None):
    owner = await create_user(f"{uuid4()}@example.com", "secret")
    team_id = await create_tenant(f"team {uuid4()}", owner.id)
    if analysis or answers:
        await set_team_llm_choice(team_id, TeamLlmChoice(analysis=analysis, answers=answers), owner)
    owner = await get_user(owner.id)
    return owner, team_id, await create_authorized_dataset("notes", owner)


async def _models_in(dataset):
    async with set_database_global_context_variables(dataset.id, dataset.owner_id):
        config = get_llm_context_config()
        return config.stage_config("extraction").llm_model, config.llm_model


@pytest.mark.asyncio
async def test_a_dataset_uses_the_choice_of_its_team_without_a_request():
    _, _, dataset = await _make_team(analysis="one", answers="two")
    assert await _models_in(dataset) == ("openai/one", "openai/two")
    assert llm_config_ctx.get() is None


@pytest.mark.asyncio
async def test_a_dataset_does_not_use_the_choice_of_the_team_around_it():
    _, team_id, _ = await _make_team(analysis="one", answers="one")
    _, _, chose_another = await _make_team(analysis="two", answers="two")
    _, _, chose_nothing = await _make_team()
    token = llm_config_ctx.set(await get_team_llm_config(team_id))
    try:
        assert await _models_in(chose_another) == ("openai/two", "openai/two")
        assert (await _models_in(chose_nothing))[1] == get_llm_config().llm_model
    finally:
        llm_config_ctx.reset(token)


@pytest.mark.asyncio
async def test_a_config_the_caller_passed_wins():
    _, _, dataset = await _make_team(analysis="one", answers="one")
    mine = get_llm_config().model_copy(update={"llm_model": "openai/mine"})
    async with set_database_global_context_variables(dataset.id, dataset.owner_id, llm_config=mine):
        assert get_llm_context_config() is mine


@pytest.mark.asyncio
async def test_nothing_of_a_question_reaches_the_server_model(monkeypatch):
    """A question asked without a request, and the calls around it that have no stage."""
    import litellm

    from cognee.context_global_variables import set_session_user_context_variable
    from cognee.infrastructure.llm.extraction import extract_summary
    from cognee.infrastructure.llm.LLMGateway import LLMGateway
    from cognee.infrastructure.llm.pipeline_stage import pipeline_stage
    from cognee.infrastructure.session.feedback_detection import analyze_turn_for_session_context
    from cognee.shared.data_models import SummarizedContent

    used = []

    async def completion(*args, model, api_key, **kwargs):
        used.append((model, api_key))
        answer = {"summary": "Short", "description": "Long"}
        return litellm.ModelResponse(
            choices=[{"message": {"role": "assistant", "content": json.dumps(answer)}}]
        )

    monkeypatch.setattr("litellm.acompletion", completion)
    owner, _, dataset = await _make_team(analysis="one", answers="two")

    async def ask():
        await set_session_user_context_variable(owner)
        await analyze_turn_for_session_context("Why?", previous_answer="Because.")
        with pipeline_stage("query"):
            await LLMGateway.acreate_structured_output("Why?", "Answer.", str)
        async with set_database_global_context_variables(dataset.id, owner.id):
            with pipeline_stage("summarization"):
                await extract_summary("Some text", SummarizedContent)

    await asyncio.create_task(ask())
    assert set(used) == {("openai/two", "k-1"), ("openai/one", "k-1")}


@pytest.mark.asyncio
async def test_a_question_does_not_keep_the_choice_of_the_person_before():
    from cognee.context_global_variables import set_session_user_context_variable

    first, _, _ = await _make_team(answers="one")
    second, _, _ = await _make_team(answers="two")
    third, _, _ = await _make_team()

    async def ask():
        models = []
        for person in (first, second, third):
            await set_session_user_context_variable(person)
            models.append(get_llm_context_config().llm_model)
        return models

    assert await asyncio.create_task(ask()) == [
        "openai/one",
        "openai/two",
        get_llm_config().llm_model,
    ]


@pytest.mark.asyncio
async def test_a_removed_answer_model_is_not_taken_for_a_server_without_a_model(monkeypatch):
    """recall() returns bare context when no model can answer; here it has to say why."""
    from cognee.modules.preflight.config_preflight import llm_available

    _, team_id, _ = await _make_team(answers="two")
    monkeypatch.setenv("LLM_MODEL_CHOICES", json.dumps(CHOICES[:1]))
    token = llm_config_ctx.set(await get_team_llm_config(team_id))
    try:
        with pytest.raises(LLMModelChoiceUnavailableError, match="two"):
            llm_available()
    finally:
        llm_config_ctx.reset(token)


def test_the_routes_show_and_change_the_choice_without_keys(monkeypatch):
    from cognee.api.client import app
    from cognee.tests.unit.modules.users.test_team_access import app_auth_dependency

    auth = app_auth_dependency()
    monkeypatch.setattr(get_llm_config(), "image_transcribe_model", "sees")
    monkeypatch.setattr(get_llm_config(), "transcription_model", "hears")

    with TestClient(app, raise_server_exceptions=False) as client:
        owner, team_id, _ = client.portal.call(_make_team)
        app.dependency_overrides[auth] = lambda: owner
        try:
            url = f"/api/v1/permissions/tenants/{team_id}/llm"
            assert client.put(url, json={"analysis": "one"}).status_code == 200
            shown = client.get(url)
            assert client.put(url, json={"analysis": "three"}).status_code == 400
        finally:
            app.dependency_overrides.pop(auth)

    body = shown.json()
    assert (body["analysis"], body["answers"]) == ("one", None)
    assert [set(choice) for choice in body["choices"]] == [{"id", "label", "provider", "model"}] * 2
    # Neither is ever the model of the team, and they are not the model for text.
    assert body["server"]["images"]["model"] == "sees"
    assert body["server"]["sound"]["model"] == "hears"
    assert "k-1" not in shown.text
