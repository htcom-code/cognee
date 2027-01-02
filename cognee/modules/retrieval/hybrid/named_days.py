"""The documents a question means when it names days: those with such a day in their name.

Daily notes and minutes often carry their date only in the name of the document. Similarity
hardly sees dates, so for "what was done on 27 August 2026" the note called ``2026-08-27`` is
rarely among the candidates. ``find_chunks_of_named_days`` reads it from the graph by its name,
without a model call, and ``HybridCandidates.lead_with`` puts its chunks first.

Which days a question asks about is read by ``asked_periods``. What does not fit into the
model at once is read in parts (``long_periods``).
"""

from datetime import datetime, timezone
from typing import Any

from cognee.modules.data.processing import document_types
from cognee.modules.retrieval.hybrid.asked_periods import read_days, read_periods
from cognee.modules.retrieval.temporal_hybrid.expansion import retrieve_in_collections
from cognee.modules.retrieval.utils.conflict_context import PASSAGE_HEADER_KEY
from cognee.modules.retrieval.utils.results import LEADING_KEY, payload


def _document_type_names() -> list[str]:
    return [
        name
        for name, kind in vars(document_types).items()
        if isinstance(kind, type) and issubclass(kind, document_types.Document)
    ]


async def find_chunks_of_named_days(
    query: str,
    unified_engine: Any,
    collections: tuple[str, ...],
    node_name: list[str] | None,
    node_name_filter_operator: str,
) -> list[Any]:
    """The chunks of the documents named after the days ``query`` asks about, in reading order.

    Where the question leaves the year open, the newest year comes first. Each chunk names its
    document above its text, because only the first chunk of a note tends to say which day it
    is about.
    """
    asked = read_periods(query)
    if not asked:
        return []
    nodes, _edges = await unified_engine.graph.get_filtered_graph_data(
        [{"type": _document_type_names()}], include_edges=False
    )
    names: dict[str, str] = {}
    years: dict[str, int] = {}
    for node_id, properties in nodes:
        name = str(properties.get("name") or "")
        same = [day for day in read_days(name) if any(period.covers(day) for period in asked)]
        if same:
            names[str(node_id)] = name
            years[str(node_id)] = max(day.year or 0 for day in same)
    if not names:
        return []

    nodes, edges = await unified_engine.graph.get_neighborhood(
        list(names), depth=1, edge_types=["is_part_of"]
    )
    places = {str(node_id): properties.get("chunk_index") or 0 for node_id, properties in nodes}
    document_of = {
        str(source): str(target)
        for source, target, relationship, _properties in edges
        if relationship == "is_part_of" and str(target) in names
    }

    def reading_order(chunk_id: str) -> tuple:
        document = document_of[chunk_id]
        return -years[document], names[document], document, places.get(chunk_id, 0)

    chunk_ids = sorted(document_of, key=reading_order)
    chunks = await retrieve_in_collections(
        unified_engine.vector, collections, chunk_ids, node_name, node_name_filter_operator
    )
    for chunk in chunks:
        chunk_payload = payload(chunk)
        document = document_of.get(str(chunk_payload.get("id") or chunk.id))
        if document:
            chunk_payload[PASSAGE_HEADER_KEY] = names[document]
            chunk_payload[LEADING_KEY] = True
    return chunks


def name_documents(chunks: list[Any]) -> None:
    """Name its document above every passage that has no header yet, and when it is from.

    Two records of the same matter look alike to the model without it, and next to the document
    of a day that was asked for, a passage without a name reads as if it were about that day.
    When the name has no day in it, the day on which the document was read in stands beside it.
    """
    for chunk in chunks:
        chunk_payload = payload(chunk)
        name = chunk_payload.get("document_name")
        if not name or chunk_payload.get(PASSAGE_HEADER_KEY):
            continue
        added = None if read_days(name) else chunk_payload.get("created_at")
        if added:
            day = datetime.fromtimestamp(int(added) / 1000, tz=timezone.utc).date()
            name = f"{name} (added {day.isoformat()})"
        chunk_payload[PASSAGE_HEADER_KEY] = name
