"""Sessions as conversations: what was asked, saved and done in each, to look through.

The rows of ``session_records`` name them, and the session cache has their contents, which it
may have dropped by now (``SESSION_TTL_SECONDS``). Visible are the caller's own sessions
and those of their agents. Whoever shares a dataset with others does not see what they asked.
"""

import heapq
import re
from collections.abc import Iterable
from datetime import datetime, timezone
from operator import attrgetter, itemgetter
from uuid import UUID, uuid4

from sqlalchemy import select, update

from cognee.exceptions import CogneeValidationError
from cognee.infrastructure.databases.cache.models import (
    FoundPassages,
    SessionAgentTraceEntry,
    SessionQAEntry,
)
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.infrastructure.session.get_session_manager import get_session_manager
from cognee.infrastructure.session.session_manager import SessionManager
from cognee.modules.agents.registry import (
    derive_connection_type,
    list_persisted_agent_connections,
    list_registered_agent_connections,
)
from cognee.modules.data.methods.read_documents import name_documents
from cognee.modules.data.models import Dataset
from cognee.modules.integrations.mcp import writes
from cognee.modules.pipelines.models import OperationOutcome, PipelineRun
from cognee.modules.pipelines.operations.run_sessions import rows_of_session
from cognee.modules.users.approval.administrators import is_administrator
from cognee.modules.users.methods import get_visible_user_ids
from cognee.modules.users.models import User
from cognee.modules.users.permissions.methods import get_permitted_dataset_ids
from cognee.modules.users.team_access import may_write_in_team

from .delete_session import delete_session
from .metrics import SessionStatus, get_effective_status_sql, make_title
from .model_costs import get_session_cost, list_model_use
from .models import SessionRecord

# How the ids of conversations begin that were begun on the search page.
_SEARCH_PREFIX = "search_"
_SEARCH_TOOL = "Cognee"

_LIST_PAGE = 30
_ENTRIES_PAGE = 100

# How programs call themselves, by the type they register with. The general types name no program.
_TOOLS = {
    "claude_code": "Claude Code",
    "codex": "Codex",
    "opencode": "OpenCode",
    "slack": "Slack",
    **dict.fromkeys(("api", "mcp", "sdk", "unknown", "workflow")),
}
# How the MCP server names a session: after the program that began it.
_NAMED_SESSION = re.compile(r"(?!mcp_|unknown_)([a-z0-9][a-z0-9_-]*)_[0-9a-f]{16}")
# Agents seldom say that they are through, so one that just stopped is no failure.
_STATES = {SessionStatus.RUNNING.value: "running", SessionStatus.FAILED.value: "failed"}
# What a conversation may be looked for by, and where its row counts that.
_SIGNS = {"failed": attrgetter("error_count"), "low": attrgetter("low_rated_count")}


class ConversationsOffError(CogneeValidationError):
    """The server keeps no sessions."""

    def __init__(self):
        super().__init__(
            "This server keeps no conversations.",
            "ConversationsOffError",
            409,
            log=False,
            remediation="Set CACHING=true.",
        )


class ConversationNotFoundError(CogneeValidationError):
    """There is no such conversation, or the caller may not know of it."""

    def __init__(self):
        super().__init__("Conversation not found.", "ConversationNotFoundError", 404, log=False)


class ConversationNotOwnedError(CogneeValidationError):
    """The caller may read the conversation, but it is one of an agent of theirs."""

    def __init__(self):
        super().__init__(
            "Only your own conversations can be deleted.",
            "ConversationNotOwnedError",
            403,
            log=False,
        )


class OtherDatasetError(CogneeValidationError):
    """A conversation of the search page is about one dataset."""

    error_code = "other_dataset"

    def __init__(self):
        super().__init__(
            "This conversation is about another dataset.",
            "OtherDatasetError",
            409,
            log=False,
            remediation="Begin a new conversation for another dataset.",
        )


def _open_sessions() -> SessionManager:
    manager = get_session_manager()
    if not manager.is_available:
        raise ConversationsOffError()
    return manager


def _make_id(record: SessionRecord) -> str:
    """Two people may use the same session id, so the owner is a part of it."""
    return f"{record.user_id}:{record.session_id}"


def _read_id(conversation_id: str) -> tuple[UUID, str]:
    owner, _, session_id = conversation_id.partition(":")
    try:
        return UUID(owner), session_id
    except ValueError as error:
        raise ConversationNotFoundError() from error


async def _list_visible(user: User, *conditions) -> tuple[list[tuple[SessionRecord, str]], set]:
    """Rows with their effective status, the last used first, and the datasets the user reads."""
    datasets = await get_permitted_dataset_ids(user.id)
    status = get_effective_status_sql()
    async with get_relational_engine().get_async_session() as session:
        rows = await session.execute(
            select(SessionRecord, status)
            .where(
                SessionRecord.user_id.in_(await get_visible_user_ids(user.id)),
                *conditions,
            )
            .order_by(
                SessionRecord.last_activity_at.desc(),
                SessionRecord.session_id,
                SessionRecord.user_id,
            )
        )
        return [(record, state) for record, state in rows], set(datasets)


async def _find_titles(manager: SessionManager, records: Iterable[SessionRecord]) -> None:
    """Look up the first question of rows from before titles were kept, once for each."""
    for record in records:
        if record.title is not None:
            continue
        turns = await manager.get_session(
            user_id=str(record.user_id), session_id=record.session_id, formatted=False
        )
        record.title = make_title(next((turn.question for turn in turns if turn.question), ""))
        async with get_relational_engine().get_async_session() as session:
            await session.execute(
                update(SessionRecord)
                .where(
                    SessionRecord.user_id == record.user_id,
                    SessionRecord.session_id == record.session_id,
                )
                .values(title=record.title)
            )
            await session.commit()


async def _find_tools(user: User, records: Iterable[SessionRecord]) -> dict[str, str | None]:
    """The program of each conversation, from its registration or else from its session id."""
    owners = await get_visible_user_ids(user.id)
    connections = [
        *await list_persisted_agent_connections(owners, active_only=False),
        *(one for one in list_registered_agent_connections() if one.user_id in owners),
    ]
    connections.sort(key=lambda one: one.last_active_at.timestamp() if one.last_active_at else 0)
    types = {(one.user_id, one.session_id): one.type for one in connections}
    tools = {}
    for record in records:
        type_ = types.get((record.user_id, record.session_id)) or derive_connection_type(
            session_id=record.session_id
        )
        tool = _TOOLS.get(type_, type_)
        if tool is None and record.session_id.startswith(_SEARCH_PREFIX):
            tool = _SEARCH_TOOL
        elif tool is None and (named := _NAMED_SESSION.fullmatch(record.session_id)):
            tool = re.sub("[-_]+", " ", named[1]).title()
        tools[_make_id(record)] = tool
    return tools


def _as_utc(moment: datetime) -> datetime:
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


async def _describe(rows, readable: set[UUID], tools: dict) -> list[dict]:
    async with get_relational_engine().get_async_session() as session:
        used = {record.dataset_id for record, _ in rows} & readable
        found = await session.execute(select(Dataset.id, Dataset.name).where(Dataset.id.in_(used)))
        datasets = {id_: {"id": id_, "name": name} for id_, name in found}
    waiting = await writes.count_waiting([record.user_id for record, _ in rows])
    return [
        {
            "id": _make_id(record),
            "title": record.title or None,
            "tool": tools[_make_id(record)],
            "dataset": datasets.get(record.dataset_id),
            "last_at": _as_utc(record.last_activity_at),
            "state": _STATES.get(state, "done"),
            "waits": waiting.get((record.user_id, record.session_id), 0),
            **{sign: count(record) for sign, count in _SIGNS.items()},
        }
        for record, state in rows
    ]


async def list_conversations(
    user: User,
    since: datetime | None = None,
    tool: str | None = None,
    find: str = "",
    after: str | None = None,
    begun_in_search: bool = False,
    sign: str | None = None,
) -> dict:
    """A page of conversations, the last used first, with all tools and counts of that time.

    ``begun_in_search`` leaves only those that were begun on the search page.
    ``find`` is looked for in the first question. ``sign`` leaves those in which a tool
    ``failed``, or an answer was rated ``low``. ``after`` is the last one of the page before.
    """
    manager = _open_sessions()
    conditions = [] if since is None else [SessionRecord.last_activity_at >= since]
    if begun_in_search:
        conditions.append(SessionRecord.session_id.startswith(_SEARCH_PREFIX, autoescape=True))
        # On this page people go on with them, which they can with their own ones only.
        conditions.append(SessionRecord.user_id == user.id)
    rows, readable = await _list_visible(user, *conditions)
    await _find_titles(manager, (record for record, _ in rows))
    tools = await _find_tools(user, (record for record, _ in rows))
    wanted = [
        row
        for row in rows
        if (tool is None or tools[_make_id(row[0])] == tool)
        and find.casefold() in row[0].title.casefold()
        and (sign is None or _SIGNS[sign](row[0]))
    ]
    start = 0
    if after is not None:
        ids = [_make_id(record) for record, _ in wanted]
        if after not in ids:
            raise ConversationNotFoundError()
        start = ids.index(after) + 1
    page = wanted[start : start + _LIST_PAGE]
    return {
        "conversations": await _describe(page, readable, tools),
        "has_more": start + len(page) < len(wanted),
        "tools": sorted({name for name in tools.values() if name}, key=str.casefold),
        "counts": {
            "all": len(rows),
            **{name: sum(count(row[0]) > 0 for row in rows) for name, count in _SIGNS.items()},
        },
    }


async def get_usage(user: User, since: datetime | None = None) -> dict:
    """What the models were used for in the conversations that ``list_conversations`` has."""
    _open_sessions()
    conditions = [SessionRecord.user_id.in_(await get_visible_user_ids(user.id))]
    if since is not None:
        conditions.append(SessionRecord.last_activity_at >= since)
    return {
        "models": await list_model_use(*conditions),
        "may_set_price": is_administrator(user),
    }


async def _get_visible(user: User, conversation_id: str):
    owner_id, session_id = _read_id(conversation_id)
    rows, readable = await _list_visible(
        user, SessionRecord.user_id == owner_id, SessionRecord.session_id == session_id
    )
    if not rows:
        raise ConversationNotFoundError()
    return rows, readable


def _to_moment(time: str, otherwise: datetime) -> datetime:
    # Steps from before their time was kept have none.
    return _as_utc(datetime.fromisoformat(time)) if time else _as_utc(otherwise)


def _turn(entry: SessionQAEntry, started_at: datetime) -> dict:
    return {
        "kind": "asked" if entry.question else "saved",
        "id": entry.qa_id,
        "at": _to_moment(entry.time, started_at),
        "question": entry.question,
        "answer": entry.answer,
        "score": entry.feedback_score,
        "feedback": entry.feedback_text,
        "found": entry.found,
    }


def _step(entry: SessionAgentTraceEntry, started_at: datetime) -> dict:
    return {
        "kind": "step",
        "id": entry.trace_id,
        "at": _to_moment(entry.time, started_at),
        "tool": entry.origin_function,
        "ok": entry.status != "error",
        "query": entry.memory_query,
        "error": entry.error_message,
    }


async def _list_entries(manager: SessionManager, record: SessionRecord) -> list[dict]:
    """Turns and steps, the oldest first."""
    whose = {"user_id": str(record.user_id), "session_id": record.session_id}
    turns = await manager.get_session(**whose, formatted=False)
    steps = await manager.get_agent_trace_session(**whose)
    return list(
        heapq.merge(
            sorted((_turn(one, record.started_at) for one in turns), key=itemgetter("at")),
            sorted((_step(one, record.started_at) for one in steps), key=itemgetter("at")),
            key=itemgetter("at"),
        )
    )


async def _add_writes(user: User, record: SessionRecord, entries: list[dict]) -> list[dict]:
    """With each turn what cognee wanted to write for it.

    A turn that the session cache has dropped comes back while something waits in it.
    """
    asked = await writes.list_of_session(record.user_id, record.session_id)
    may_write = await may_write_in_team(user)
    for entry in entries:
        if rows := asked.pop(entry["id"], None):
            entry |= writes.describe(rows, user, may_write)
    dropped = [
        {
            "kind": "asked",
            "id": turn_id,
            "at": _to_moment(rows[0].turn["at"], record.started_at),
            "question": rows[0].turn["question"],
            "answer": rows[0].turn["found"]["answer"] or "",
            "score": None,
            "feedback": None,
            "found": FoundPassages.model_validate(rows[0].turn["found"]),
            **writes.describe(rows, user, may_write),
        }
        for turn_id, rows in asked.items()
        if any(row.state == "waiting" for row in rows)
    ]
    return sorted([*entries, *dropped], key=itemgetter("at"))


async def describe_found(
    found: Iterable[FoundPassages | None], dataset_id: UUID | None
) -> list[dict | None]:
    """What was found with the names of its documents.

    ``dataset_id`` is None when the reader may not read the dataset, and then not its text.
    """
    found = list(found)
    ids = {passage.data_id for one in found if one for passage in one.passages if passage.data_id}
    documents = {} if dataset_id is None else await name_documents(dataset_id, ids)
    return [
        one
        and {
            "way": one.way,
            "answer": one.answer,
            "passages": None
            if dataset_id is None
            else [
                {"document": documents.get(passage.data_id), "text": passage.text}
                for passage in one.passages
            ],
            "partly": one.partly,
            "total": one.total if dataset_id else None,
            "code": one.code if dataset_id else None,
            "things": one.things if dataset_id and one.way == "answer" else None,
        }
        for one in found
    ]


async def open_search_conversation(
    user: User, conversation_id: str | None, dataset_id: UUID
) -> str | None:
    """The session that a question of the search page belongs to, a new one without an id.

    None when the server keeps no conversations.

    Raises:
        ConversationNotFoundError: It is not one that the user began on the search page.
        OtherDatasetError: It is about another dataset.
    """
    if not get_session_manager().is_available:
        return None
    if conversation_id is None:
        return f"{_SEARCH_PREFIX}{uuid4()}"
    owner_id, session_id = _read_id(conversation_id)
    if owner_id != user.id or not is_search_session(session_id):
        raise ConversationNotFoundError()
    [[(record, _)], _] = await _get_visible(user, conversation_id)
    if record.dataset_id != dataset_id:
        raise OtherDatasetError()
    return session_id


async def keep_found(
    user: User, session_id: str, dataset_id: UUID, question: str, found: FoundPassages
) -> SessionQAEntry:
    """Keep what was found with its question, which an answering search has stored already."""
    manager = get_session_manager(dataset_id=dataset_id)
    whose = {"user_id": str(user.id), "session_id": session_id}
    qa_id = None
    if found.way == "answer":
        turns = await manager.get_session(**whose)
        # Without ``found`` it is the one just stored, not the same question asked before.
        qa_id = next(
            (one.qa_id for one in reversed(turns) if one.question == question and not one.found),
            None,
        )
    if qa_id is None:
        qa_id = await manager.add_qa(
            **whose,
            question=question,
            context="",
            answer=found.answer or "",
            found=found.model_dump(),
        )
    else:
        await manager.update_qa(**whose, qa_id=qa_id, found=found.model_dump())
    [turn] = await manager.get_session_entries_by_ids(**whose, qa_ids=[qa_id])
    return turn


def is_search_session(session_id: str) -> bool:
    return session_id.startswith(_SEARCH_PREFIX)


def make_conversation_id(user: User, session_id: str) -> str:
    return f"{user.id}:{session_id}"


async def _get_learned(record: SessionRecord) -> dict | None:
    """The last time that ``improve()`` took this conversation into a dataset."""
    async with get_relational_engine().get_async_session() as session:
        run = await session.scalar(
            select(PipelineRun)
            .where(
                PipelineRun.id.in_(rows_of_session(record.session_id)),
                PipelineRun.user_id == record.user_id,
                PipelineRun.operation_name == "improve",
                PipelineRun.outcome != OperationOutcome.NOOP.value,
            )
            .order_by(PipelineRun.created_at.desc())
            .limit(1)
        )
    if run is None:
        return None
    succeeded = run.outcome == OperationOutcome.SUCCEEDED.value
    return {"state": "done" if succeeded else "failed", "at": _as_utc(run.ended_at)}


async def get_conversation(user: User, conversation_id: str, before: str | None = None) -> dict:
    """One conversation with its last entries, or with those before the entry ``before``."""
    manager = _open_sessions()
    rows, readable = await _get_visible(user, conversation_id)
    record = rows[0][0]
    await _find_titles(manager, [record])
    entries = await _add_writes(user, record, await _list_entries(manager, record))
    end = len(entries)
    if before is not None:
        end = next((at for at, one in enumerate(entries) if one["id"] == before), None)
        if end is None:
            raise ConversationNotFoundError()
    start = max(0, end - _ENTRIES_PAGE)
    page = entries[start:end]
    turns = [one for one in page if one["kind"] != "step"]
    readable_id = record.dataset_id if record.dataset_id in readable else None
    for turn, found in zip(
        turns, await describe_found((turn["found"] for turn in turns), readable_id)
    ):
        turn["found"] = found
    [described] = await _describe(rows, readable, await _find_tools(user, [record]))
    return {
        **described,
        "session_id": record.session_id,
        "started_at": _as_utc(record.started_at),
        "entries": page,
        "has_earlier": start > 0,
        "model": record.last_model,
        "tokens": record.tokens_in + record.tokens_out,
        "cost": await get_session_cost(record),
        "learned": await _get_learned(record),
        "may_delete": record.user_id == user.id,
    }


async def delete_conversation(user: User, conversation_id: str) -> None:
    """Delete an own conversation. What was learned from it stays in the dataset."""
    _open_sessions()
    [[(record, _)], _] = await _get_visible(user, conversation_id)
    if record.user_id != user.id:
        raise ConversationNotOwnedError()
    await delete_session(user.id, record.session_id)
    await writes.forget_session(user.id, record.session_id)
