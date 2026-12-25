"""Tool calls on POST /api/v1/responses run as the authenticated caller.

The router authenticates the request and hands that user to
``dispatch_function``; every dispatched operation (search, cognify/add) runs
with the caller's permissions. ``prune`` is not dispatchable at all: it is an
instance-wide system wipe with no per-user scope, and nothing a model-chosen
tool call may reach.
"""

import importlib
import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from cognee.api.v1.responses.dispatch_function import dispatch_function
from cognee.api.v1.responses.routers.get_responses_router import get_responses_router
from cognee.modules.users.methods import get_authenticated_user

dispatch_module = importlib.import_module("cognee.api.v1.responses.dispatch_function")
router_module = importlib.import_module("cognee.api.v1.responses.routers.get_responses_router")


def _caller():
    return SimpleNamespace(id=uuid4(), email="caller@example.com", is_active=True, tenant_id=None)


def _tool_call(name, **arguments):
    return {
        "id": "call_1",
        "type": "function",
        "function": {"name": name, "arguments": json.dumps(arguments)},
    }


@pytest.mark.asyncio
async def test_search_runs_as_the_given_user(monkeypatch):
    caller = _caller()
    search = AsyncMock(return_value=["hit"])
    monkeypatch.setattr(dispatch_module, "search", search)

    result = await dispatch_function(_tool_call("search", search_query="what is x"), caller)

    assert result == ["hit"]
    assert search.await_args.kwargs["user"] is caller


@pytest.mark.asyncio
async def test_cognify_runs_as_the_given_user(monkeypatch):
    caller = _caller()
    add = AsyncMock()
    cognify = AsyncMock()
    monkeypatch.setattr(dispatch_module, "add", add)
    monkeypatch.setattr(dispatch_module, "cognify", cognify)

    await dispatch_function(_tool_call("cognify", text="remember this"), caller)

    assert add.await_args.kwargs["user"] is caller
    assert cognify.await_args.kwargs["user"] is caller


@pytest.mark.asyncio
async def test_cognify_adds_the_model_text_as_literal_text(monkeypatch):
    """The model's text is never resolved as a path or URL."""
    add = AsyncMock()
    monkeypatch.setattr(dispatch_module, "add", add)
    monkeypatch.setattr(dispatch_module, "cognify", AsyncMock())

    await dispatch_function(_tool_call("cognify", text="CI/CD"), _caller())

    item = add.await_args.kwargs["data"]
    assert (item.data, item.literal_text) == ("CI/CD", True)


@pytest.mark.asyncio
async def test_prune_is_not_dispatchable():
    result = await dispatch_function(_tool_call("prune"), _caller())

    assert result == "Error: Unknown function prune"
    assert not hasattr(dispatch_module, "prune")
    assert not hasattr(dispatch_module, "get_default_user")


def _post(monkeypatch, body, create_response):
    monkeypatch.setattr(router_module.LLMGateway, "create_response", create_response)
    app = FastAPI()
    app.include_router(get_responses_router(), prefix="/api/v1/responses")
    app.dependency_overrides[get_authenticated_user] = _caller
    return TestClient(app).post("/api/v1/responses/", json=body)


def test_router_dispatches_as_the_authenticated_caller(monkeypatch):
    caller = _caller()
    dispatched = AsyncMock(return_value="ok")
    monkeypatch.setattr(router_module, "dispatch_function", dispatched)
    create_response = AsyncMock(
        return_value={
            "id": "resp_1",
            "output": [
                {
                    "type": "function_call",
                    "name": "search",
                    "arguments": json.dumps({"search_query": "q"}),
                    "call_id": "call_1",
                }
            ],
            "usage": {},
        }
    )
    monkeypatch.setattr(router_module.LLMGateway, "create_response", create_response)

    app = FastAPI()
    app.include_router(get_responses_router(), prefix="/api/v1/responses")
    app.dependency_overrides[get_authenticated_user] = lambda: caller

    response = TestClient(app).post(
        "/api/v1/responses/", json={"input": "search for q", "model": "cognee-v1"}
    )

    assert response.status_code == 200, response.text
    assert response.json()["toolCalls"][0]["output"]["status"] == "success"
    assert dispatched.await_count == 1
    assert dispatched.await_args.args[1] is caller


def test_router_asks_the_servers_model_and_names_no_provider(monkeypatch):
    """The request goes through the gateway; the route holds no client, model or address."""
    create_response = AsyncMock(return_value={"output": []})

    response = _post(monkeypatch, {"input": "hello"}, create_response)

    assert response.status_code == 200, response.text
    assert create_response.await_args.args == ("hello",)
    # Not sent by the caller: the server's own temperature stays.
    assert set(create_response.await_args.kwargs) == {"tools", "tool_choice"}
    assert not hasattr(router_module, "openai")
    assert "gpt-" not in Path(router_module.__file__).read_text()


def test_router_passes_a_temperature_the_caller_sent(monkeypatch):
    create_response = AsyncMock(return_value={"output": []})

    _post(monkeypatch, {"input": "hello", "temperature": 0.5}, create_response)

    assert create_response.await_args.kwargs["temperature"] == 0.5


def test_router_sends_the_callers_tools_in_the_responses_format(monkeypatch):
    create_response = AsyncMock(return_value={"output": []})
    tool = {
        "type": "function",
        "function": {
            "name": "search",
            "description": "find",
            "parameters": {"type": "object", "properties": {"search_query": {"type": "string"}}},
        },
    }

    _post(monkeypatch, {"input": "hello", "tools": [tool]}, create_response)

    assert create_response.await_args.kwargs["tools"] == [
        {
            "type": "function",
            "name": "search",
            "description": "find",
            "parameters": {"type": "object", "properties": {"search_query": {"type": "string"}}},
        }
    ]
