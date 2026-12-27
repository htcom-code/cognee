"""What the documents of a dataset tell about: things and how they are connected.

The graph also holds how it is stored: documents, pieces of them, summaries and types. Readers
of these functions see none of that, only which documents a thing comes from.
"""

import asyncio
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from cognee.context_global_variables import set_database_global_context_variables
from cognee.infrastructure.databases.graph import get_graph_engine
from cognee.modules.data.models import Dataset


@dataclass(frozen=True)
class Thing:
    id: str
    name: str
    type: str
    links: int

    def to_dict(self) -> dict[str, Any]:
        return {"id": self.id, "name": self.name, "type": self.type, "links": self.links}


@dataclass(frozen=True)
class ThingGraph:
    """``things`` has the most connected ones first; ``links`` are (from, to, label)."""

    things: dict[str, Thing] = field(default_factory=dict)
    links: list[tuple[str, str, str]] = field(default_factory=list)
    notes: dict[str, str] = field(default_factory=dict)
    documents: dict[str, set[str]] = field(default_factory=dict)

    def links_between(self, ids: set[str]) -> list[tuple[str, str]]:
        """Which of these things are connected, each pair once."""
        return list(
            dict.fromkeys((a, b) for a, b, _ in self.links if a in ids and b in ids and a != b)
        )


def _sort_key(thing: Thing) -> tuple[int, str, str]:
    return -thing.links, thing.name, thing.id


def _one_spelling(types: dict[str, str]) -> dict[str, str]:
    """Types that differ only in capitals are one: the engine's ``Timestamp`` and a language
    model's ``timestamp``. The spelling that more things have is taken."""
    by_word = {}
    for name, _ in Counter(sorted(types.values())).most_common():
        by_word.setdefault(name.casefold(), name)
    return {node_id: by_word[name.casefold()] for node_id, name in types.items()}


def build_thing_graph(nodes: list, edges: list) -> ThingGraph:
    """Pick the things out of what ``get_graph_data`` returned."""
    from cognee.modules.visualization.preprocessor import (
        derive_node_name,
        resolve_semantic_types,
        stage_for_node,
    )

    infos = {str(node_id): {**info, "id": str(node_id)} for node_id, info in nodes}
    stages = {node_id: stage_for_node(info) for node_id, info in infos.items()}
    triples = [(str(edge[0]), str(edge[1]), str(edge[2])) for edge in edges]
    types = resolve_semantic_types(
        list(infos.values()),
        [{"source": a, "target": b, "relationship_type": label} for a, b, label in triples],
    )

    types = _one_spelling(
        {node_id: types[node_id] for node_id in infos if stages[node_id] == "entity"}
    )

    links, piece_of, found_in = [], defaultdict(set), defaultdict(set)
    counts: Counter[str] = Counter()
    for a, b, label in triples:
        ends = stages.get(a), stages.get(b)
        if ends == ("entity", "entity"):
            links.append((a, b, label))
            counts.update({a, b})
        elif ends[0] == "chunk" and label == "is_part_of":
            piece_of[a].add(b)
        elif ends == ("chunk", "entity"):
            found_in[b].add(a)

    things = sorted(
        (
            Thing(node_id, derive_node_name(info, node_id), types[node_id], counts[node_id])
            for node_id, info in infos.items()
            if stages[node_id] == "entity"
        ),
        key=_sort_key,
    )
    return ThingGraph(
        things={thing.id: thing for thing in things},
        links=links,
        notes={
            thing.id: note.strip()
            for thing in things
            if isinstance(note := infos[thing.id].get("description"), str)
            and note.strip() not in ("", thing.name)
        },
        documents={
            thing.id: {document for piece in found_in[thing.id] for document in piece_of[piece]}
            for thing in things
        },
    )


async def read_thing_graph(dataset: Dataset) -> ThingGraph:
    """Read it anew. The caller has checked that the user may read the dataset."""
    async with set_database_global_context_variables(dataset.id, dataset.owner_id):
        nodes, edges = await (await get_graph_engine()).get_graph_data()
    return await asyncio.to_thread(build_thing_graph, nodes, edges)


def describe_view(graph: ThingGraph, most: int, type_name: str | None) -> dict[str, Any]:
    """The ``most`` connected things, of one type if it is named, and the counts of all."""
    shown = [
        thing for thing in graph.things.values() if type_name is None or thing.type == type_name
    ][:most]
    return {
        "things": [thing.to_dict() for thing in shown],
        "links": graph.links_between({thing.id for thing in shown}),
        "thing_count": len(graph.things),
        "link_count": len(graph.links),
        "types": [
            {"name": name, "count": count}
            for name, count in Counter(thing.type for thing in graph.things.values()).most_common()
        ],
    }


def find_things(graph: ThingGraph, word: str) -> list[dict[str, Any]]:
    """The things with ``word`` in their name, the most connected first."""
    wanted = word.casefold().strip()
    return [thing.to_dict() for thing in graph.things.values() if wanted in thing.name.casefold()]


def describe_connections(
    graph: ThingGraph, thing_id: str, after: str | None, limit: int
) -> dict[str, Any]:
    """A page of a thing's connections, the most connected things first.

    ``after`` is the thing of the last connection on the page before. Two things can have
    several connections; they stay on one page, which is then longer than ``limit``.
    """
    connections = [
        (graph.things[b if a == thing_id else a], label, a == thing_id)
        for a, b, label in graph.links
        if thing_id in (a, b)
    ]
    connections.sort(key=lambda one: (_sort_key(one[0]), one[1], not one[2]))
    if after is not None and after in graph.things:
        last = _sort_key(graph.things[after])
        connections = [one for one in connections if _sort_key(one[0]) > last]
    end = min(limit, len(connections))
    while 0 < end < len(connections) and connections[end][0].id == connections[end - 1][0].id:
        end += 1
    return {
        "connections": [
            {"thing": thing.to_dict(), "label": label, "outward": outward}
            for thing, label, outward in connections[:end]
        ],
        "has_more": end < len(connections),
    }


def things_of_document(graph: ThingGraph, document_id: UUID) -> list[Thing]:
    """What was found in one document, the most connected first."""
    return [
        thing for thing in graph.things.values() if str(document_id) in graph.documents[thing.id]
    ]
