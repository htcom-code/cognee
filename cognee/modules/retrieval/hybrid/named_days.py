"""The documents a question means when it names a day: those with that day in their name.

Daily notes and minutes often carry their date only in the name of the document. Similarity
hardly sees dates, so for "what was done on 27 August 2026" the note called ``2026-08-27`` is
rarely among the candidates. ``find_chunks_of_named_days`` reads it from the graph by its name,
without a model call, and ``HybridCandidates.lead_with`` puts its chunks first.

Only whole days count. A month or a range would bring more documents than an answer can take.
"""

import re
from typing import Any, NamedTuple

from cognee.modules.data.processing import document_types
from cognee.modules.retrieval.temporal_hybrid.expansion import retrieve_in_collections
from cognee.modules.retrieval.utils.conflict_context import PASSAGE_HEADER_KEY
from cognee.modules.retrieval.utils.results import LEADING_KEY, payload

_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
# With a capital: "may 5" is usually the verb.
_MONTH_NAME = (
    r"(?P<name>Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?"
    r"|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?"
)
_YEAR = r"(?P<year>(?:19|20)\d{2})"
_MONTH = r"(?P<month>1[0-2]|0?[1-9])"
_DAY = r"(?P<day>3[01]|[12]\d|0?[1-9])"
_DAYS = tuple(
    re.compile(pattern)
    for pattern in (
        # 2026-08-27, 2026_08_27, 2026/8/27, 2026. 8. 27.
        rf"(?<!\d){_YEAR}(?P<between>[-_/]|\.\s?){_MONTH}(?P=between){_DAY}(?!\d)",
        # 20260827
        rf"(?<!\d){_YEAR}(?P<month>1[0-2]|0[1-9])(?P<day>3[01]|[12]\d|0[1-9])(?!\d)",
        # 2026년 8월 27일, 26년 8월 27일, 8월 27일; "27일간" is a length of time
        rf"(?<!\d)(?:(?P<year>(?:19|20)?\d{{2}})년\s*)?(?<!\d){_MONTH}월\s*{_DAY}일(?!간)",
        # August 27, 2026 and August 27
        rf"\b{_MONTH_NAME}\s+{_DAY}(?:st|nd|rd|th)?(?![\d\w])(?:,?\s+{_YEAR}(?!\d))?",
        # 27 August 2026 and 27 August
        rf"(?<!\d){_DAY}(?:st|nd|rd|th)?\s+(?:of\s+)?{_MONTH_NAME}(?!\w)(?:,?\s+{_YEAR}(?!\d))?",
    )
)


class NamedDay(NamedTuple):
    """A day as it was written; ``year`` is None when none was."""

    year: int | None
    month: int
    day: int

    def is_same(self, other: "NamedDay") -> bool:
        """The same day, where a year that was not written fits every year."""
        years = {self.year, other.year} - {None}
        return self[1:] == other[1:] and len(years) < 2


def read_days(text: str) -> set[NamedDay]:
    """Every day that is written out in ``text``."""
    days = set()
    for pattern in _DAYS:
        for match in pattern.finditer(text):
            found = match.groupdict()
            year = int(found["year"]) if found.get("year") else None
            if year is not None and year < 100:
                year += 2000
            month = _MONTHS.index(found["name"][:3]) + 1 if "name" in found else found["month"]
            days.add(NamedDay(year, int(month), int(found["day"])))
    return days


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
    """The chunks of the documents named after a day in ``query``, in reading order.

    With a day that has no year the newest document comes first. Each chunk names its document
    above its text, because only the first chunk of a note tends to say which day it is about.
    """
    asked = read_days(query)
    if not asked:
        return []
    nodes, _edges = await unified_engine.graph.get_filtered_graph_data(
        [{"type": _document_type_names()}], include_edges=False
    )
    names: dict[str, str] = {}
    years: dict[str, int] = {}
    for node_id, properties in nodes:
        name = str(properties.get("name") or "")
        same = [day for day in read_days(name) if any(day.is_same(one) for one in asked)]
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
