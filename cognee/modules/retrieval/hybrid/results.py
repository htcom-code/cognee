"""Result shapes specific to hybrid retrieval.

The readers shared with every other retriever live in
``cognee.modules.retrieval.utils.results``.
"""

from cognee.modules.retrieval.utils.results import LEADING_KEY, payload


def empty_hybrid_result() -> dict:
    return {"chunks": [], "chunk_summaries": {}, "entities": [], "facts": []}


_LANES = ("chunks", "entities", "facts")


def count_pieces(retrieved: dict | None) -> int:
    return sum(len((retrieved or {}).get(lane) or []) for lane in _LANES)


def keep_pieces(retrieved: dict, count: int) -> dict:
    """The first ``count`` pieces, taken from the lanes in turn: each is ranked for itself.

    The chunks the question asked for by their day come before all of that.
    """
    ranked = sorted(
        (not payload(piece).get(LEADING_KEY), rank, place, lane)
        for place, lane in enumerate(_LANES)
        for rank, piece in enumerate(retrieved.get(lane) or [])
    )
    taken = [lane for *_, lane in ranked[:count]]
    return {
        **retrieved,
        **{lane: (retrieved.get(lane) or [])[: taken.count(lane)] for lane in _LANES},
    }


def payload_matches_node_filter(
    result_payload: dict,
    node_name: list[str] | None,
    node_name_filter_operator: str,
) -> bool:
    if not node_name:
        return True

    belongs_to_set = result_payload.get("belongs_to_set")
    if not isinstance(belongs_to_set, list):
        return False

    payload_sets = {str(name) for name in belongs_to_set}
    requested_sets = {str(name) for name in node_name}
    if node_name_filter_operator == "AND":
        return requested_sets.issubset(payload_sets)
    return bool(payload_sets & requested_sets)
