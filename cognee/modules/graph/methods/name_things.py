"""Which nodes of a graph are things that people see, by the ids a search kept."""

from collections.abc import Iterable

from cognee.context_global_variables import set_database_global_context_variables
from cognee.infrastructure.databases.graph import get_graph_engine
from cognee.modules.data.models import Dataset

from .read_code import read_code


async def name_things(dataset: Dataset, node_ids: Iterable[str]) -> list[dict[str, str]]:
    """The things among these nodes, in this order and each once, named as in ``read_things``.

    Only these nodes are read. Pieces of documents, summaries and types are left out, and so
    are an import in code, which is no thing by itself, and what is not in the graph any more.
    The caller has checked that the user may read it.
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
    stages = {node_id: stage_for_node(node) for node_id, node in nodes.items()}
    code = read_code({id_: node for id_, node in nodes.items() if stages[id_] == "other"}, [])
    named = []
    for node_id in ids:
        if stages.get(node_id) == "entity":
            node = nodes[node_id]
            name, type_ = derive_node_name(node, node_id), types.get(node_id) or node["type"]
        elif part := code.parts.get(node_id):
            name, type_ = part.name, part.type
        else:
            continue
        named.append({"id": node_id, "name": name, "type": type_})
    return named
