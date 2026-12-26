"""Sessions as conversations: what was asked, saved and done in each, to look through.

The rows of ``session_records`` name them, and the session cache has their contents, which it
may have dropped by now (``SESSION_TTL_SECONDS``). Visible are the caller's own sessions,
those of their agents, and those in datasets the caller may read.
"""

import heapq
from collections.abc import Iterable
from datetime import datetime, timezone
from operator import itemgetter
from uuid import UUID

from sqlalchemy import or_, select, update

from cognee.exceptions import CogneeValidationError
from cognee.infrastructure.databases.cache.models import SessionAgentTraceEntry, SessionQAEntry
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.infrastructure.session.get_session_manager import get_session_manager
from cognee.infrastructure.session.session_manager import SessionManager
from cognee.modules.agents.registry import (
    derive_connection_type,
    list_persisted_agent_connections,
    list_registered_agent_connections,
)
from cognee.modules.data.models import Dataset
from cognee.modules.pipelines.models import OperationOutcome, PipelineRun
from cognee.modules.pipelines.operations.run_sessions import rows_of_session
from cognee.modules.users.methods import get_visible_user_ids
from cognee.modules.users.models import User
from cognee.modules.users.permissions.methods import get_permitted_dataset_ids
from cognee.modules.users.system_accounts.kind import shown_name

from .delete_session import delete_session
from .metrics import SessionStatus, get_effective_status_sql, make_title
from .models import SessionModelUsage, SessionRecord
from .usage_tracking import has_price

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
# Agents seldom say that they are through, so one that just stopped is no failure.
_STATES = {SessionStatus.RUNNING.value: "running", SessionStatus.FAILED.value: "failed"}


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
    """The caller may read the conversation, but it is somebody else's."""

    def __init__(self):
        super().__init__(
            "Only your own conversations can be deleted.",
            "ConversationNotOwnedError",
            403,
            log=False,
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
                or_(
                    SessionRecord.user_id.in_(await get_visible_user_ids(user.id)),
                    SessionRecord.dataset_id.in_(datasets),
                ),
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
        tools[_make_id(record)] = _TOOLS.get(type_, type_)
    return tools


def _as_utc(moment: datetime) -> datetime:
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


async def _describe(user: User, rows, readable: set[UUID], tools: dict) -> list[dict]:
    async with get_relational_engine().get_async_session() as session:
        owners = await session.scalars(
            select(User).where(User.id.in_({record.user_id for record, _ in rows}))
        )
        names = {owner.id: shown_name(owner) for owner in owners.unique()}
        used = {record.dataset_id for record, _ in rows} & readable
        found = await session.execute(select(Dataset.id, Dataset.name).where(Dataset.id.in_(used)))
        datasets = {id_: {"id": id_, "name": name} for id_, name in found}
    return [
        {
            "id": _make_id(record),
            "title": record.title or None,
            "tool": tools[_make_id(record)],
            "dataset": datasets.get(record.dataset_id),
            "owner": {
                "email": names.get(record.user_id, ""),
                "is_you": record.user_id == user.id,
            },
            "last_at": _as_utc(record.last_activity_at),
            "state": _STATES.get(state, "done"),
        }
        for record, state in rows
    ]


async def list_conversations(
    user: User,
    since: datetime | None = None,
    tool: str | None = None,
    find: str = "",
    after: str | None = None,
) -> dict:
    """A page of conversations, the last used first, and all tools of that time.

    ``find`` is looked for in the first question. ``after`` is the last one of the page before.
    """
    manager = _open_sessions()
    conditions = [] if since is None else [SessionRecord.last_activity_at >= since]
    rows, readable = await _list_visible(user, *conditions)
    await _find_titles(manager, (record for record, _ in rows))
    tools = await _find_tools(user, (record for record, _ in rows))
    wanted = [
        row
        for row in rows
        if (tool is None or tools[_make_id(row[0])] == tool)
        and find.casefold() in row[0].title.casefold()
    ]
    start = 0
    if after is not None:
        ids = [_make_id(record) for record, _ in wanted]
        if after not in ids:
            raise ConversationNotFoundError()
        start = ids.index(after) + 1
    page = wanted[start : start + _LIST_PAGE]
    return {
        "conversations": await _describe(user, page, readable, tools),
        "has_more": start + len(page) < len(wanted),
        "tools": sorted({name for name in tools.values() if name}, key=str.casefold),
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


async def _get_cost(record: SessionRecord) -> float | None:
    """None when one of its models has no price here: 0 would say that it was free."""
    async with get_relational_engine().get_async_session() as session:
        models = await session.scalars(
            select(SessionModelUsage.model).where(
                SessionModelUsage.user_id == record.user_id,
                SessionModelUsage.session_id == record.session_id,
            )
        )
        if not all(has_price(model) for model in models):
            return None
    return record.cost_usd + record.embedding_cost_usd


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
    entries = await _list_entries(manager, record)
    end = len(entries)
    if before is not None:
        end = next((at for at, one in enumerate(entries) if one["id"] == before), None)
        if end is None:
            raise ConversationNotFoundError()
    start = max(0, end - _ENTRIES_PAGE)
    [described] = await _describe(user, rows, readable, await _find_tools(user, [record]))
    return {
        **described,
        "started_at": _as_utc(record.started_at),
        "entries": entries[start:end],
        "has_earlier": start > 0,
        "model": record.last_model,
        "tokens": record.tokens_in + record.tokens_out,
        "cost": await _get_cost(record),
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
