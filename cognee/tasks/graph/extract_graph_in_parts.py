"""Extract a chunk's graph in parts when the model's answer for the whole chunk is cut off."""

import re
from collections.abc import Awaitable, Callable

from pydantic import BaseModel

from cognee.infrastructure.llm.exceptions import LLMOutputTruncatedError
from cognee.shared.data_models import KnowledgeGraph
from cognee.shared.logging_utils import get_logger
from cognee.tasks.chunks.chunk_by_word import chunk_by_word
from cognee.tasks.graph.exceptions import GraphExtractionAnswerTooLongError

logger = get_logger("extract_graph_in_parts")

# A chunk is halved, and a half that is cut off again is halved once more. A quarter
# whose answer still does not fit is a runaway answer, not dense text.
MAX_SPLIT_LEVELS = 2

_TABLE_ROW_OR_LIST_ITEM = re.compile(r"\s*(\||[-*+]\s|\d+[.)]\s)")


def split_near_middle(text: str) -> tuple[str, str] | None:
    """Cut ``text`` in two at the sentence or line end nearest its middle.

    A sentence end inside a table row or list item is not a place to cut; the end of
    that line is. Returns None when there is no place to cut. The two parts joined
    are ``text``.
    """
    cuts = {match.end() for match in re.finditer(r"\n", text)}
    position = 0
    for word, word_type in chunk_by_word(text):
        position += len(word)
        if word_type == "word" or position in cuts:
            continue
        line_start = text.rfind("\n", 0, position) + 1
        if not _TABLE_ROW_OR_LIST_ITEM.match(text, line_start):
            cuts.add(position)

    # White space after a sentence stays with it.
    following = re.compile(r"\s*")
    cuts = {following.match(text, cut).end() for cut in cuts}
    cuts = [cut for cut in cuts if text[:cut].strip() and text[cut:].strip()]
    if not cuts:
        return None
    cut = min(sorted(cuts), key=lambda cut: abs(cut - len(text) / 2))
    return text[:cut], text[cut:]


def merge_graphs(first: KnowledgeGraph, second: KnowledgeGraph) -> KnowledgeGraph:
    """One graph with the nodes and edges of both parts of a chunk.

    Node ids are local to one extracted graph. An id of ``second`` that ``first``
    uses for a node with another name gets a new id, so that both nodes are kept;
    the same id with the same name is the same entity. Fields other than nodes and
    edges are those of ``first``: graph construction reads only nodes and edges.
    """
    names = {node.id: node.name for node in first.nodes}
    renamed = {
        node.id: f"{node.id}#2"
        for node in second.nodes
        if node.id in names and names[node.id] != node.name
    }
    nodes = [
        node.model_copy(update={"id": renamed.get(node.id, node.id)})
        for node in second.nodes
        if node.id not in names or node.id in renamed
    ]
    edges = [
        edge.model_copy(
            update={
                "source_node_id": renamed.get(edge.source_node_id, edge.source_node_id),
                "target_node_id": renamed.get(edge.target_node_id, edge.target_node_id),
            }
        )
        for edge in second.edges
    ]
    return first.model_copy(
        update={"nodes": [*first.nodes, *nodes], "edges": [*first.edges, *edges]}
    )


async def extract_graph_in_parts(
    text: str,
    graph_model: type[BaseModel],
    extract: Callable[[str], Awaitable[BaseModel]],
    document_name: str | None = None,
    level: int = 0,
) -> BaseModel:
    """Extract the graph of ``text`` with ``extract``, in parts when its answer is cut off.

    An answer that fits is returned as it is. One that ended for length is not asked
    for again: the text is cut in two near its middle, each part is extracted, one
    after the other, and their graphs are merged, at most ``MAX_SPLIT_LEVELS`` deep.
    A relationship between an entity named only in one part and one named only in
    the other is not extracted.

    Raises:
        GraphExtractionAnswerTooLongError: An answer was cut off and the text cannot
            be extracted in parts: ``graph_model`` is not a ``KnowledgeGraph`` (two
            objects of another model cannot be merged), the text has no place to
            cut, or it was already cut ``MAX_SPLIT_LEVELS`` times.
    """
    try:
        return await extract(text)
    except LLMOutputTruncatedError as error:
        parts = None
        if not issubclass(graph_model, KnowledgeGraph):
            reason = (
                f"a graph of the custom model {graph_model.__name__} cannot be extracted in parts"
            )
        elif level == MAX_SPLIT_LEVELS:
            reason = (
                f"the text was already cut {MAX_SPLIT_LEVELS} times, down to {len(text)} characters"
            )
        else:
            parts = split_near_middle(text)
            reason = f"the text of {len(text)} characters has no sentence or line end to cut at"
        if parts is None:
            raise GraphExtractionAnswerTooLongError(
                document_name, error.model, error.prompt_tokens, error.completion_tokens, reason
            ) from error

    logger.warning(
        "The graph answer for %d characters of document '%s' was cut off for length; "
        "extracting it in two parts (level %d of %d)",
        len(text),
        document_name,
        level + 1,
        MAX_SPLIT_LEVELS,
    )
    # One after the other: when the first part fails, the second is not generated.
    graphs = [
        await extract_graph_in_parts(part, graph_model, extract, document_name, level + 1)
        for part in parts
    ]
    return merge_graphs(*graphs)
