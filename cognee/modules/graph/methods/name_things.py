"""Which nodes of a graph are things that people see, by the ids a search kept."""

from collections.abc import Iterable
from typing import Any

from cognee.context_global_variables import set_database_global_context_variables
from cognee.infrastructure.databases.graph import get_graph_engine
from cognee.modules.data.models import Dataset

_CODE = {"CodeModule": "file", "CodeFileReference": "file", "ApiEndpoint": "route"}
_SYMBOLS = {
    "getter": "method",
    "document": "file",
    **dict.fromkeys(("struct", "interface", "type", "enum"), "class"),
}


def _type_of_code(node: dict[str, Any]) -> str | None:
    if node.get("type") == "CodeSymbol":
        kind = node.get("symbol_kind") or "symbol"
        return _SYMBOLS.get(kind, kind)
    return _CODE.get(node.get("type"))


async def name_things(dataset: Dataset, node_ids: Iterable[str]) -> list[dict[str, str]]:
    """The things among these nodes, in this order and each once, named as in ``read_things``.

    Only these nodes are read. Pieces of documents, summaries and types are left out, and so
    is what is not in the graph any more. The caller has checked that the user may read it.
    """
    from cognee.modules.visualization.preprocessor import derive_node_name, stage_for_node
    from cognee.modules.visualization.subgraph_data import resolve_entity_types

    ids = list(dict.fromkeys(node_ids))
    if not ids:
        return []
    async with set_database_global_context_variables(dataset.id, dataset.owner_id):
        graph = await get_graph_engine()
        nodes = {str(node["id"]): node for node in await graph.get_nodes(ids)}
        types = await resolve_entity_types(graph, list(nodes.items())) or {}
    named = []
    for node_id in ids:
        node = nodes.get(node_id)
        if node is None:
            continue
        if stage_for_node(node) == "entity":
            type_ = types.get(node_id) or node["type"]
        else:
            type_ = _type_of_code(node)
        if type_:
            named.append({"id": node_id, "name": derive_node_name(node, node_id), "type": type_})
    return named
