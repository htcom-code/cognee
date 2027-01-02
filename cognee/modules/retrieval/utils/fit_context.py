"""Give the model as much of what was found as it can take, the most relevant first.

Pieces are what a retriever found: chunks, triplets, or the chunks, entities and facts of
hybrid retrieval. Whole pieces are left out, never parts of one, and the context is rendered
again from the others, so that it, the references and the session record agree. See
"Fitting the context" in docs/retrieval-internals.md.
"""

from collections.abc import Awaitable, Callable
from typing import Any, NamedTuple

from cognee.infrastructure.llm.exceptions import LLMInputTooLongError
from cognee.infrastructure.llm.pipeline_stage import pipeline_stage
from cognee.infrastructure.llm.utils import estimate_tokens, get_llm_input_room
from cognee.modules.retrieval.utils.completion import SessionPrompt, build_completion_prompts
from cognee.shared.logging_utils import get_logger

logger = get_logger("fit_context")


class ContextUsed(NamedTuple):
    """How many of the pieces that were found the model was given."""

    used: int
    found: int


def get_answer_room() -> int | None:
    """The tokens that the prompts of an answer may have together, None when not known."""
    with pipeline_stage("query"):
        return get_llm_input_room()


def make_answer_prompts(
    retriever, query: str, session: SessionPrompt | None = None
) -> Callable[[str], tuple[str, str]]:
    """The two messages in which ``retriever`` asks ``query`` over a context."""

    def prompts(context: str) -> tuple[str, str]:
        return build_completion_prompts(
            query=query,
            context=context,
            user_prompt_path=retriever.user_prompt_path,
            system_prompt_path=retriever.system_prompt_path,
            system_prompt=getattr(retriever, "system_prompt", None),
            session=session,
        )

    return prompts


def fits_into_model(prompts: Callable[[str], tuple[str, str]], context: str) -> bool:
    """Whether the model can take the prompts over ``context``; yes without a known size."""
    room = get_answer_room()
    return room is None or sum(map(estimate_tokens, prompts(context))) <= room


async def fit_context(
    retriever,
    retrieved_objects: Any,
    *,
    render: Callable[[Any], Awaitable[str]],
    prompts: Callable[[str], tuple[str, str]],
    context: str | None = None,
) -> tuple[Any, str]:
    """The leading pieces of ``retrieved_objects`` that fit into the model, and their context.

    ``context`` is that of all of them, when it is rendered already. Without a known context
    size everything is kept.

    Raises:
        LLMInputTooLongError: Not one piece fits.
    """
    if context is None:
        context = await render(retrieved_objects)
    room = get_answer_room()
    if room is None or not isinstance(context, str):
        return retrieved_objects, context

    def measure(text: str) -> int:
        return sum(estimate_tokens(prompt) for prompt in prompts(text))

    if measure(context) <= room:
        return retrieved_objects, context

    found = retriever.count_context_pieces(retrieved_objects)
    best = None
    fits, too_many = 0, found
    while too_many - fits > 1:
        count = (fits + too_many) // 2
        kept = retriever.keep_context_pieces(retrieved_objects, count)
        text = await render(kept)
        if measure(text) <= room:
            fits, best = count, (kept, text)
        else:
            too_many = count
    if best is None:
        rest = measure("")
        raise LLMInputTooLongError(
            f"The question, its instructions and the conversation take about {rest} tokens "
            f"of the {room} there are for them and for what was found."
        )
    logger.info("The model is given %d of the %d pieces that were found.", fits, found)
    return best
