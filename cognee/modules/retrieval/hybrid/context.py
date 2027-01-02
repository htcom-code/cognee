from typing import Any

from cognee.modules.retrieval.hybrid.entities import format_entities
from cognee.modules.retrieval.hybrid.facts import format_facts
from cognee.modules.retrieval.utils.conflict_context import PASSAGE_HEADER_KEY, format_conflicts
from cognee.modules.retrieval.utils.results import LEADING_KEY, display_value, payload, result_id

# In a result: what the model noted of the asked days, when their passages are too long for it
# (``long_periods``). The notes stand in the context in place of these passages.
NOTES = "notes"


def _attached_conflict_texts(retrieved_objects: dict) -> set[str]:
    """Conflict explanations the chunk, entity and fact sections already carry.

    They get one block of their own at the end, so the related-facts section
    must not repeat them.
    """
    return {
        text
        for item in (
            *retrieved_objects.get("chunks", []),
            *retrieved_objects.get("entities", []),
            *retrieved_objects.get("facts", []),
        )
        for text in payload(item).get("conflicts", [])
    }


def format_hybrid_context(global_context: str, retrieved_objects: Any) -> str:
    retrieved_objects = retrieved_objects or {}
    conflict_texts = _attached_conflict_texts(retrieved_objects)
    sections = (
        global_context,
        _format_notes(retrieved_objects),
        format_passages(_passages_shown(retrieved_objects)),
        format_entities(retrieved_objects.get("entities", [])),
        format_facts(retrieved_objects.get("facts", []), exclude_texts=conflict_texts),
        format_conflicts(conflict_texts),
    )
    return "\n\n".join(section for section in sections if section)


def format_hybrid_context_batch(global_contexts, retrieved_objects_list) -> list[str]:
    return [
        format_hybrid_context(global_context, retrieved)
        for global_context, retrieved in zip(global_contexts, retrieved_objects_list)
    ]


def extract_context_object_ids(retrieved_objects: Any) -> dict[str, list[str]] | None:
    # The nodes that a fact is about add nothing here: ratings are for what was matched.
    # Rendered entity edges contribute edge_object_id when the graph stamped one.
    if not isinstance(retrieved_objects, dict):
        return None

    node_ids = set()
    edge_ids = set()
    for chunk in retrieved_objects.get("chunks", []):
        chunk_id = result_id(chunk)
        if chunk_id:
            node_ids.add(chunk_id)

    for entity in retrieved_objects.get("entities", []):
        if not isinstance(entity, dict):
            continue
        entity_id = display_value(entity.get("id"))
        if entity_id:
            node_ids.add(entity_id)
        for edge in entity.get("edges", []):
            if not isinstance(edge, dict):
                continue
            for key in ("source_id", "target_id"):
                edge_node_id = display_value(edge.get(key))
                if edge_node_id:
                    node_ids.add(edge_node_id)
            edge_object_id = display_value(edge.get("edge_object_id"))
            if edge_object_id:
                edge_ids.add(edge_object_id)

    used_ids = {}
    if node_ids:
        used_ids["node_ids"] = sorted(node_ids)
    if edge_ids:
        used_ids["edge_ids"] = sorted(edge_ids)
    return used_ids or None


def _format_notes(retrieved_objects: dict) -> str:
    notes = retrieved_objects.get(NOTES)
    if notes is None:
        return ""
    return "## Notes from all documents of the days that were asked for\n" + (
        "\n".join(notes) or "Nothing in them bears on the question."
    )


def _passages_shown(retrieved_objects: dict) -> list[Any]:
    chunks = retrieved_objects.get("chunks") or []
    if NOTES not in retrieved_objects:
        return chunks
    return [chunk for chunk in chunks if not payload(chunk).get(LEADING_KEY)]


def format_passage(chunk: Any) -> str:
    """The text of one chunk below the name of its source, or "" when it has no text."""
    chunk_payload = payload(chunk)
    text = display_value(chunk_payload.get("text"))
    if not text:
        return ""
    source = display_value(chunk_payload.get(PASSAGE_HEADER_KEY))
    header = f"source: {source}\n" if source else ""
    return header + _metadata_lines(chunk_payload.get("external_metadata")) + text


def format_passages(chunks: list[Any]) -> str:
    passages = [passage for passage in map(format_passage, chunks or []) if passage]
    if not passages:
        return ""
    return "## Relevant passages\n" + "\n---\n".join(passages)


def _metadata_lines(metadata: Any) -> str:
    """``key: value`` lines above a passage, for the projected metadata only.

    The retriever sets ``external_metadata`` to the allowlisted dict when the
    caller opted in (``project_external_metadata``); anything else, including
    the raw JSON text a chunk stores, is not rendered.
    """
    if not isinstance(metadata, dict) or not metadata:
        return ""
    return "".join(f"{key}: {value}\n" for key, value in metadata.items())
