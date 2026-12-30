"""What the documents of a dataset tell about: things and how they are connected.

The graph also holds how it is stored: documents, pieces of them, summaries and types. Readers
of these functions see none of that, only which documents a thing comes from.
"""

import asyncio
from collections import Counter, defaultdict
from dataclasses import asdict, dataclass, field
from itertools import islice, pairwise
from typing import Any
from uuid import UUID

import networkx as nx

from cognee.context_global_variables import set_database_global_context_variables
from cognee.infrastructure.databases.graph import get_graph_engine
from cognee.modules.data.models import Dataset


@dataclass(frozen=True)
class Thing:
    id: str
    name: str
    type: str
    links: int
    dataset_count: int = 1

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class ThingGraph:
    """``things`` has the most connected ones first; ``links`` are (from, to, label).

    ``datasets`` says of each thing and document in which of the datasets it is.
    """

    things: dict[str, Thing] = field(default_factory=dict)
    links: list[tuple[str, str, str]] = field(default_factory=list)
    notes: dict[str, str] = field(default_factory=dict)
    documents: dict[str, set[str]] = field(default_factory=dict)
    datasets: dict[str, list[UUID]] = field(default_factory=dict)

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


def build_thing_graph(parts: dict[UUID, tuple[list, list]]) -> ThingGraph:
    """Pick the things out of what ``get_graph_data`` returned for each dataset.

    What has the same id is one thing. The id of an entity is made of its name, so two things
    of one name in different datasets become one, whether they are the same or not.
    """
    from cognee.modules.visualization.preprocessor import (
        derive_node_name,
        resolve_semantic_types,
        stage_for_node,
    )

    infos: dict[str, dict[str, Any]] = {}
    datasets = defaultdict(list)
    for dataset_id, (nodes, _) in parts.items():
        for node_id, info in ((str(node_id), info) for node_id, info in nodes):
            # The first dataset that says something about it is heard.
            known = {key: value for key, value in infos.get(node_id, {}).items() if value}
            infos[node_id] = {**info, **known, "id": node_id}
            datasets[node_id].append(dataset_id)
    stages = {node_id: stage_for_node(info) for node_id, info in infos.items()}
    triples = list(
        dict.fromkeys(
            (str(edge[0]), str(edge[1]), str(edge[2]))
            for _, edges in parts.values()
            for edge in edges
        )
    )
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
            Thing(
                node_id,
                derive_node_name(info, node_id),
                types[node_id],
                counts[node_id],
                len(datasets[node_id]),
            )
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
        datasets=dict(datasets),
    )


async def read_thing_graph(datasets: list[Dataset]) -> ThingGraph:
    """Read it anew, of several datasets as one. The caller has checked that the user may read them."""
    parts = {}
    for dataset in datasets:
        async with set_database_global_context_variables(dataset.id, dataset.owner_id):
            parts[dataset.id] = await (await get_graph_engine()).get_graph_data()
    return await asyncio.to_thread(build_thing_graph, parts)


def describe_view(
    graph: ThingGraph, most: int, type_name: str | None = None, shared: bool = False
) -> dict[str, Any]:
    """The ``most`` connected things, and the counts of all.

    With ``type_name`` only those of one type, with ``shared`` those in more than one dataset.
    """
    shown = [
        thing
        for thing in graph.things.values()
        if (type_name is None or thing.type == type_name)
        and (not shared or thing.dataset_count > 1)
    ][:most]
    return {
        "things": [thing.to_dict() for thing in shown],
        "links": graph.links_between({thing.id for thing in shown}),
        "thing_count": len(graph.things),
        "link_count": len(graph.links),
        "shared_count": sum(thing.dataset_count > 1 for thing in graph.things.values()),
        "types": [
            {"name": name, "count": count}
            for name, count in Counter(thing.type for thing in graph.things.values()).most_common()
        ],
    }


def describe_all(graph: ThingGraph, datasets: list[UUID]) -> dict[str, Any]:
    """Every thing and connection, small enough to send for tens of thousands of things.

    Lists of equal length, the most connected thing first. A thing is named by its place in
    them, a dataset by its place in ``datasets``. ``pairs`` is from, to, from, to and so on.
    """
    things = list(graph.things.values())
    types = [name for name, _ in Counter(thing.type for thing in things).most_common()]
    place_of_type = {name: place for place, name in enumerate(types)}
    place_of_dataset = {dataset_id: place for place, dataset_id in enumerate(datasets)}
    place_of = {thing.id: place for place, thing in enumerate(things)}
    return {
        "types": types,
        "ids": [thing.id for thing in things],
        "names": [thing.name for thing in things],
        "type": [place_of_type[thing.type] for thing in things],
        "links": [thing.links for thing in things],
        "datasets": [
            [place_of_dataset[one] for one in graph.datasets[thing.id]] for thing in things
        ],
        "pairs": [place_of[one] for pair in graph.links_between(set(place_of)) for one in pair],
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


def find_paths(graph: ThingGraph, start: str, end: str, most: int) -> list[list[dict[str, Any]]]:
    """The shortest ways between two things, whichever way the connections go, shortest first.

    Each step names a thing and how it is connected with the one before it. Without a
    connection between the two there is no way.
    """
    labels: dict[tuple[str, str], str] = {}
    for a, b, label in graph.links:
        labels.setdefault((a, b), label)
    net = nx.Graph(list(labels))
    net.add_nodes_from((start, end))

    def step(before: str, thing_id: str) -> dict[str, Any]:
        outward = (before, thing_id) in labels
        label = labels[(before, thing_id) if outward else (thing_id, before)]
        return {"thing": graph.things[thing_id].to_dict(), "label": label, "outward": outward}

    first = {"thing": graph.things[start].to_dict(), "label": None, "outward": True}
    try:
        ways = list(islice(nx.shortest_simple_paths(net, start, end), most))
    except nx.NetworkXNoPath:
        return []
    return [[first, *(step(a, b) for a, b in pairwise(way))] for way in ways]


def things_of_document(graph: ThingGraph, document_id: UUID) -> list[Thing]:
    """What was found in one document, the most connected first."""
    return [
        thing for thing in graph.things.values() if str(document_id) in graph.documents[thing.id]
    ]
