"""A search names what it found as the things of the dataset are named: one table for both."""

from contextlib import nullcontext
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from cognee.modules.graph.methods import name_things
from cognee.modules.graph.methods.read_things import build_thing_graph


def _node(type_, name, **more):
    return {"type": type_, "name": name, "repo": "shop", **more}


NODES = {
    "module": _node("CodeModule", "api"),
    "file": _node("CodeFileReference", "api/main.ts"),
    "readme": _node("CodeSymbol", "README", symbol_kind="document"),
    "function": _node("CodeSymbol", "api.run", symbol_kind="function"),
    "getter": _node("CodeSymbol", "Api.name", symbol_kind="getter"),
    "struct": _node("CodeSymbol", "Order", symbol_kind="struct"),
    "constant": _node("CodeSymbol", "LIMIT", symbol_kind="constant"),
    "symbol": _node("CodeSymbol", "something"),
    "route": _node("ApiEndpoint", "/orders"),
    "package": _node(
        "ExternalDependency",
        "package.json:zod",
        fact_properties={"type": "package", "package_name": "zod"},
    ),
    "import": _node("ExternalDependency", "api -> zod", fact_properties='{"source": "external"}'),
    "flow": _node("CodeFlow", "main"),
    "ida": {"type": "Entity", "name": "Ida"},
    "piece": {"type": "DocumentChunk", "text": "The Ida is old."},
}


@pytest.mark.asyncio
async def test_a_node_has_the_name_and_type_it_has_among_the_things(monkeypatch):
    async def get_nodes(ids):
        return [{"id": one, **NODES[one]} for one in ids if one in NODES]

    graph = SimpleNamespace(get_nodes=get_nodes, get_entity_type_names=AsyncMock(return_value={}))
    monkeypatch.setattr(name_things, "get_graph_engine", AsyncMock(return_value=graph))
    monkeypatch.setattr(
        name_things, "set_database_global_context_variables", lambda *_: nullcontext()
    )
    dataset = SimpleNamespace(id=uuid4(), owner_id=uuid4())
    named = await name_things.name_things(dataset, [*NODES, "gone", "ida"])

    things = build_thing_graph({dataset.id: (list(NODES.items()), [])}).things
    assert [one["id"] for one in named] == [id_ for id_ in NODES if id_ in things]
    assert not {"import", "flow", "piece", "gone"} & {one["id"] for one in named}
    for one in named:
        assert (one["name"], one["type"]) == (things[one["id"]].name, things[one["id"]].type)
    assert {"id": "package", "name": "zod", "type": "package"} in named
