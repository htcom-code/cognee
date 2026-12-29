"""A question of the search page: one dataset, one conversation, and the text it is answered from."""

from collections.abc import Callable
from datetime import datetime, timezone
from itertools import zip_longest
from typing import Any, Literal
from uuid import UUID, uuid4

from cognee.exceptions import CogneeSystemError
from cognee.infrastructure.databases.cache.models import FoundPassage, FoundPassages
from cognee.modules.data.methods.get_authorized_dataset import get_authorized_dataset
from cognee.modules.graph.utils.fact_conflicts import is_rejected_fact
from cognee.modules.integrations.mcp import writes
from cognee.modules.retrieval.exceptions.exceptions import NoDataError
from cognee.modules.retrieval.utils.results import display_value, payload
from cognee.modules.search.types import SearchType
from cognee.modules.session_lifecycle.conversations import (
    describe_found,
    keep_found,
    make_conversation_id,
    open_search_conversation,
)
from cognee.modules.users.models import User
from cognee.shared.logging_utils import get_logger

from .answer_with_tools import MODEL_FAILURES, answer_with_tools, say_what_was_done

logger = get_logger("ask")


class NoAnswerError(CogneeSystemError):
    """The model failed, or wrote nothing."""

    error_code = "no_answer"

    def __init__(self, reason: str = "It wrote nothing."):
        super().__init__(
            f"The language model gave no answer. {reason}",
            "NoAnswerError",
            502,
            remediation="Try again, or look at what was found without an answer.",
        )


def _chunk_passage(chunk: Any) -> FoundPassage:
    fields = payload(chunk)
    return FoundPassage(
        data_id=display_value(fields.get("document_id")),
        text=display_value(fields.get("text")) or "",
    )


def _edge_text(edge: Any) -> str:
    fields = edge.attributes
    if is_rejected_fact(fields):
        return ""
    relation = fields.get("relationship_type") or fields.get("relationship_name")
    return fields.get("edge_text") or " ".join(
        str(part)
        for part in (edge.node1.attributes.get("name"), relation, edge.node2.attributes.get("name"))
        if part
    )


def _entity_text(entity: dict) -> str | None:
    """A thing and what is known of it, a line each. The model gets it as Markdown, a person not."""
    name = display_value(entity.get("name"))
    if not name:
        return None
    kind = display_value(entity.get("type"))
    known = (display_value(edge.get("text")) for edge in entity.get("edges") or [])
    return "\n".join([f"{name} ({kind})" if kind else name, *(text for text in known if text)])


def _graph_passage(to_text: Callable[[Any], str | None]) -> Callable[[Any], FoundPassage]:
    return lambda piece: FoundPassage(data_id=None, text=to_text(piece) or "")


def list_passages(retrieved: Any) -> list[FoundPassage]:
    """What a hybrid search retrieved as texts, in the order in which the model is given less.

    A list is what graph completion found, which answers for hybrid where a dataset has no
    chunks.
    """
    if isinstance(retrieved, dict):
        lanes = [
            map(_chunk_passage, retrieved.get("chunks") or []),
            map(_graph_passage(_entity_text), retrieved.get("entities") or []),
            map(_graph_passage(lambda fact: fact.get("text")), retrieved.get("facts") or []),
        ]
        passages = [one for rank in zip_longest(*lanes) for one in rank if one]
    else:
        passages = [_graph_passage(_edge_text)(edge) for edge in retrieved or []]
    return [one for one in passages if one.text]


async def _find(
    user: User,
    dataset_id: UUID,
    question: str,
    way: str,
    session_id: str | None,
    results: int | None,
) -> FoundPassages:
    # The search imports half of cognee, and this is loaded with every router.
    from cognee.api.v1.search.search import search

    nothing = FoundPassages(way=way, answer=None, passages=[], partly=False)
    try:
        [result] = await search(
            question,
            query_type=SearchType.HYBRID_COMPLETION,
            user=user,
            dataset_ids=[dataset_id],
            session_id=session_id,
            only_context=way == "passages",
            verbose=True,
            **({} if results is None else {"top_k": results}),
        )
    except NoDataError:
        return nothing
    except MODEL_FAILURES as error:
        # The text of a provider may name its address, which is for the server log.
        raise NoAnswerError("It failed.") from error
    passages = list_passages(result["objects_result"])
    if not passages:
        # A model answers from nothing, too. That is no answer from the dataset.
        return nothing
    answer = None
    if way == "answer":
        answer = "\n\n".join(str(text) for text in result["text_result"] or [] if text).strip()
        if not answer:
            raise NoAnswerError()
    return FoundPassages(way=way, answer=answer, passages=passages, partly="context_used" in result)


async def ask(
    user: User,
    dataset_id: UUID,
    question: str,
    way: Literal["answer", "passages"],
    conversation_id: str | None = None,
    results: int | None = None,
) -> dict:
    """Ask a dataset that ``user`` may read, and keep the turn when conversations are kept.

    ``results`` is the ``top_k`` of the search, whose own default counts without it.
    """
    session_id = await open_search_conversation(user, conversation_id, dataset_id)
    with_tools = None
    if way == "answer":

        async def find_passages() -> FoundPassages:
            return await _find(user, dataset_id, question, "passages", session_id, results)

        try:
            with_tools = await answer_with_tools(user, question, session_id, find_passages)
        except MODEL_FAILURES as error:
            raise NoAnswerError("It failed.") from error
    if with_tools is None:
        found = await _find(user, dataset_id, question, way, session_id, results)
        prepared = []
    else:
        found, prepared = with_tools
    [described] = await describe_found([found], dataset_id)
    if session_id is None:
        turn_id, at = str(uuid4()), datetime.now(timezone.utc)
    else:
        entry = await keep_found(user, session_id, dataset_id, question, found)
        turn_id, at = entry.qa_id, datetime.fromisoformat(entry.time)
        conversation_id = make_conversation_id(user, session_id)
    turn = {"id": turn_id, "question": question, "at": at, "found": described}
    if prepared and session_id is not None:
        kept = {"question": question, "at": at.isoformat(), "found": found.model_dump()}
        await writes.keep(user, session_id, turn_id, dataset_id, kept, prepared)
        rows = (await writes.list_of_session(user.id, session_id))[turn_id]
        turn |= writes.describe(rows)
    return {
        "conversation_id": None if session_id is None else conversation_id,
        "turn": turn,
    }


async def decide(user: User, write_id: UUID, yes: bool) -> dict:
    """Approve or reject what cognee wants to write. Returns the turn it was asked in.

    One that was decided already stays as it is.

    Raises:
        EntityNotFoundError: If nobody asked the user that.
    """
    row = await writes.get_own(write_id, user)
    try:
        decided = await (writes.approve if yes else writes.reject)(row, user)
    except MODEL_FAILURES as error:
        raise NoAnswerError("It could not make the change in what stands there now.") from error
    rows = (await writes.list_of_session(user.id, row.session_id))[row.turn_id]
    is_over = all(one.state not in ("waiting", "writing") for one in rows)
    if decided and is_over and any(one.state != "rejected" for one in rows):
        try:
            await writes.keep_after(rows, await say_what_was_done(rows))
        except MODEL_FAILURES:
            # What was decided is done, and each write says for itself how it went.
            logger.warning("The model did not say what was written", exc_info=True)
        rows = (await writes.list_of_session(user.id, row.session_id))[row.turn_id]
    may_read = await get_authorized_dataset(user, row.dataset_id, "read") is not None
    [found] = await describe_found(
        [FoundPassages.model_validate(row.turn["found"])], row.dataset_id if may_read else None
    )
    return {
        "id": row.turn_id,
        "question": row.turn["question"],
        "at": datetime.fromisoformat(row.turn["at"]),
        "found": found,
        **writes.describe(rows),
    }
