"""How far the graph of a dataset is, in the few words that a person needs."""

from dataclasses import dataclass
from uuid import UUID

from cognee.modules.data.methods.read_documents import count_documents_in_graph

from .memory_status import SEARCH_LEVEL_CHUNKS, SEARCH_LEVEL_NONE, get_memory_status


@dataclass(frozen=True)
class BuildState:
    """``done`` of ``total`` documents are in the graph; ``reason`` is why a build failed."""

    state: str  # empty, building, ready or failed
    done: int
    total: int
    answers: str  # what a search reads right now: nothing, text or all
    reason: str | None = None


async def get_build_state(dataset_id: UUID) -> BuildState:
    done, total = await count_documents_in_graph(dataset_id)
    memory = (await get_memory_status([dataset_id]))[str(dataset_id)]
    if total == 0:
        state = "empty"
    elif memory.is_active:
        state = "building"
    elif memory.is_failure or done < total:
        # Documents that no build took in are as good as a build that failed: both need another.
        state = "failed"
    else:
        state = "ready"
    answers = {SEARCH_LEVEL_NONE: "nothing", SEARCH_LEVEL_CHUNKS: "text"}.get(
        memory.search_level, "all"
    )
    return BuildState(
        state=state,
        done=done,
        total=total,
        answers=answers if total else "nothing",
        reason=memory.error_message if state == "failed" else None,
    )
