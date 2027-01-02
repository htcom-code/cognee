"""A refused or failed recall is an MCP error in plain words, and tags narrow a recall."""

import json
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
import pytest
import pytest_asyncio
from fastmcp import Client
from src import server
from src.cognee_client import CogneeClient

from cognee.modules.users.exceptions import PermissionDeniedError

DATASET = str(uuid4())
REFUSED = (
    "Request owner does not have necessary permission: [read] for all datasets requested. "
    "[PermissionDeniedError]"
)
CALLS = [
    ("recall", {"query": "q"}),
    ("code_search", {"operation": "explore", "query": "q"}),
]


@pytest_asyncio.fixture
async def api(monkeypatch):
    """The Cognee API: ``recall`` is its answer to a recall, or the error of the connection."""
    state = SimpleNamespace(recall=httpx.Response(200, json=[]), sent=[])

    def handle(request):
        if request.url.path == "/api/v1/permissions/mcp":
            return httpx.Response(200, json={"scope": "read"})
        if request.url.path == "/api/v1/recall":
            state.sent.append(json.loads(request.content))
            if isinstance(state.recall, Exception):
                raise state.recall
            return state.recall
        if request.url.path == "/api/v1/activity/calls":
            return httpx.Response(204)
        return httpx.Response(200, json=[])

    client = CogneeClient(api_url="http://cognee-api:8000")
    await client.client.aclose()
    client.client = httpx.AsyncClient(transport=httpx.MockTransport(handle))
    monkeypatch.setattr(server, "cognee_client", client)
    try:
        yield state
    finally:
        await client.close()


async def call(tool: str, arguments: dict):
    async with Client(server.mcp) as client:
        return await client.call_tool(tool, arguments, raise_on_error=False)


@pytest.mark.asyncio
@pytest.mark.parametrize(("tool", "arguments"), CALLS)
@pytest.mark.parametrize(
    ("answer", "said"),
    [
        (httpx.Response(403, json={"detail": REFUSED}), "is not shared with you"),
        (httpx.Response(403, json={"detail": "This account is closed."}), "This account is closed"),
        (httpx.Response(422, json={"detail": "Unknown scope."}), "Unknown scope."),
        (httpx.Response(502, text=""), "HTTP 502"),
        (httpx.ReadTimeout(""), "did not answer in time"),
        (httpx.ConnectError("All connection attempts failed"), "could not be reached"),
    ],
)
async def test_a_refused_or_failed_recall_is_an_error(api, tool, arguments, answer, said):
    api.recall = answer

    result = await call(tool, {**arguments, "dataset_ids": DATASET})

    assert result.is_error
    assert said in result.content[0].text
    assert "cognee-api" not in result.content[0].text


@pytest.mark.asyncio
async def test_a_refusal_in_direct_mode_reads_the_same(monkeypatch):
    client = CogneeClient()
    client.cognee = SimpleNamespace(recall=AsyncMock(side_effect=PermissionDeniedError()))
    monkeypatch.setattr(server, "cognee_client", client)

    result = await call("recall", {"query": "q", "dataset_ids": DATASET})

    assert result.is_error
    assert "is not shared with you" in result.content[0].text


@pytest.mark.asyncio
@pytest.mark.parametrize(("tool", "arguments"), CALLS)
async def test_finding_nothing_is_not_an_error(api, tool, arguments):
    result = await call(tool, arguments)

    assert not result.is_error
    assert result.content[0].meta["cognee/memory"]["count"] == 0


@pytest.mark.asyncio
async def test_api_mode_sends_the_tags_beside_the_datasets(api):
    await call("recall", {"query": "q", "node_name": ["a", "b"], "dataset_ids": DATASET})
    await call("recall", {"query": "q"})

    tagged, plain = api.sent
    assert tagged["node_name"] == ["a", "b"]
    assert tagged["dataset_ids"] == [DATASET]
    assert "node_name" not in plain


@pytest.mark.asyncio
async def test_direct_mode_passes_the_tags(monkeypatch):
    client = CogneeClient()
    client.cognee = SimpleNamespace(recall=AsyncMock(return_value=[{"text": "found"}]))
    monkeypatch.setattr(server, "cognee_client", client)

    await call("recall", {"query": "q", "node_name": ["a"]})
    assert client.cognee.recall.await_args.kwargs["node_name"] == ["a"]

    await call("recall", {"query": "q"})
    assert "node_name" not in client.cognee.recall.await_args.kwargs


@pytest.mark.asyncio
async def test_an_empty_list_of_tags_never_widens_the_search(api):
    result = await call("recall", {"query": "q", "node_name": []})

    assert result.is_error
    assert "at least one tag" in result.content[0].text
    assert api.sent == []
