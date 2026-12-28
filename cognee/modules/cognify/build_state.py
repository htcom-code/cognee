"""How far the graph of a dataset is, in the few words that a person needs."""

from dataclasses import dataclass
from uuid import UUID

from cognee.modules.data.methods.read_documents import count_documents_in_graph

from .memory_status import (
    SEARCH_LEVEL_CHUNKS,
    SEARCH_LEVEL_GRAPH,
    SEARCH_LEVEL_NONE,
    MemoryStatus,
    datasets_with_indexed_items,
    get_memory_status,
)


@dataclass(frozen=True)
class BuildState:
    """``done`` of ``total`` documents are in the graph; ``reason`` is why a build failed."""

    state: str  # empty, building, ready, behind or failed
    done: int
    total: int
    answers: str  # what a search reads right now: nothing, text or all
    reason: str | None = None


def state_of(done: int, total: int, memory: MemoryStatus) -> str:
    """The word for a graph with ``done`` of ``total`` documents in it, and what ran on it."""
    if total == 0:
        return "empty"
    if memory.is_active:
        return "building"
    if memory.is_failure:
        return "failed"
    # Behind: documents came in after the last build, or were only added. Nothing went wrong.
    return "behind" if done < total else "ready"


def state_of_several(states: list[str]) -> str:
    """One word for several graphs shown as one: what needs attention first."""
    for state in ("building", "failed", "behind"):
        if state in states:
            return state
    return "ready" if "ready" in states else "empty"


async def get_build_state(dataset_id: UUID) -> BuildState:
    done, total = await count_documents_in_graph(dataset_id)
    memory = (await get_memory_status([dataset_id]))[str(dataset_id)]
    state = state_of(done, total, memory)
    level = memory.search_level
    if level == SEARCH_LEVEL_GRAPH and done == 0:
        # The graph was built once and has been emptied since, to be built anew. The runs of
        # that time still stand; the documents say what there is now.
        indexed = await datasets_with_indexed_items([dataset_id])
        level = SEARCH_LEVEL_CHUNKS if indexed else SEARCH_LEVEL_NONE
    answers = {SEARCH_LEVEL_NONE: "nothing", SEARCH_LEVEL_CHUNKS: "text"}.get(level, "all")
    return BuildState(
        state=state,
        done=done,
        total=total,
        answers=answers if total else "nothing",
        reason=memory.error_message if state == "failed" else None,
    )
