"""What cognee wants to write at an MCP server for an answer in the web UI.

It is shown to the person as it will be, and waits for as long as they like. Once approved it is
sent one time: the row goes from "waiting" to "writing" in one statement, so that of two approvals
only one sends. What was changed at the service meanwhile is not overwritten, but shown again.
"""

import json
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass, replace
from datetime import datetime, timezone
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import delete, func, select, update

from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.call_log.methods import record_call
from cognee.modules.integrations.models.McpSource import McpWrite
from cognee.modules.notifications.tools import describe_tool, get_field
from cognee.modules.users.exceptions import PermissionDeniedError
from cognee.modules.users.models import User
from cognee.modules.users.team_access.levels import require_write_access
from cognee.shared.logging_utils import get_logger

from .accounts import get_reach
from .errors import McpSourceError
from .integration import McpIntegration, get_mcp_integration, is_connected, record_source_event
from .known import know, suggest
from .link import McpLink
from .reading import list_parts
from .use import UsableTool
from .wish import Bring

logger = get_logger("mcp_writes")

_TEXTS = ("text", "body", "content", "markdown")
_TITLES = ("title", "name", "subject")
_LINKS = ("document.url", "url", "href", "link", "html_url")
# Of Outline: how the text goes into what is there.
_MODE, _FIND = "editMode", "findText"
# Of Outline too: false makes a draft, also of what was public.
_PUBLISH = "publish"
# Of Outline: how a document looks in its lists. A format other than Markdown is not among them,
# because the card shows the text as Markdown.
_LOOKS = ("icon", "color", "fullWidth")
# Those that can be approved: nothing was sent, or the service refused it.
_OPEN = ("waiting", "refused")


@dataclass(frozen=True)
class Prepared:
    """A write as it is shown, and what is sent for it."""

    tool: UsableTool
    arguments: dict[str, Any]
    shown: dict[str, Any]
    state: str = "waiting"
    href: str | None = None
    answer: str | None = None


def _first(arguments: dict[str, Any], names: tuple[str, ...]) -> str | None:
    return next((name for name in names if isinstance(arguments.get(name), str)), None)


async def _find_way(integration: McpIntegration, link: McpLink) -> tuple[Bring | None, bool]:
    """How documents are read there, and whether cognee knows this kind of service."""
    tools = [describe_tool(tool) for tool in await link.list_tools()]
    known = know(tools) is not None
    return suggest(tools) if known else integration.wish.bring, known


def _set_apart(arguments: dict[str, Any], text_param: str) -> dict[str, Any]:
    """Outline puts what is added into the paragraph next to it, unless a line break is between."""
    text = arguments[text_param]
    mode = arguments.get(_MODE)
    if mode == "append":
        text = "\n\n" + text.lstrip("\n")
    elif mode == "prepend":
        text = text.rstrip("\n") + "\n\n"
    return {**arguments, text_param: text}


def _put_into(before: str, arguments: dict[str, Any], text: str) -> str:
    """The whole text as it will be.

    Raises:
        McpSourceError: If the part to replace does not stand there.
    """
    mode = arguments.get(_MODE, "replace")
    if mode == "append":
        return before.rstrip() + "\n\n" + text.lstrip("\n")
    if mode == "prepend":
        return text.rstrip("\n") + "\n\n" + before.lstrip()
    if mode == "patch":
        part = arguments.get(_FIND)
        if not part or part not in before:
            raise McpSourceError("tool_fails", f"What {_FIND} says does not stand in the text.")
        return before.replace(part, text, 1)
    return text


async def _read_before(
    link: McpLink, way: Bring, document_id: str
) -> tuple[str | None, str | None, str | None, str | None]:
    """The text, title, place and address of what is to be changed."""
    try:
        answer = await link.call(way.read.tool, {**way.read.fixed, way.read.id_param: document_id})
    except McpSourceError as error:
        if error.error_code != "tool_fails":
            raise
        return None, None, None, None
    title = get_field(answer, "document.title") or get_field(answer, "title")
    text, place = get_field(answer, way.read.text_at), get_field(answer, "breadcrumb")
    return text, title, place, _find_link(answer)


def _get_visibility(tool: UsableTool, arguments: dict[str, Any], what: str) -> str | None:
    """Of a document at Outline: "published", "draft", or None when it stays as it is."""
    publish = arguments.get(_PUBLISH)
    if publish is None and what == "new" and _PUBLISH in tool.schema.get("properties", {}):
        # What Outline does when nobody says.
        publish = True
    return {True: "published", False: "draft"}[publish] if isinstance(publish, bool) else None


async def prepare(tool: UsableTool, arguments: dict[str, Any], link: McpLink) -> Prepared:
    """What would be written, to be looked at. Nothing is.

    Raises:
        McpSourceError: If it cannot be: the text to replace is not there.
    """
    way, known = await _find_way(tool.integration, link)
    text_param, title_param = _first(arguments, _TEXTS), _first(arguments, _TITLES)
    text = arguments[text_param] if text_param else None
    title = arguments[title_param] if title_param else None
    used = {text_param, title_param}
    # Sent, but nothing to decide about: the card shows what they do, or they change only looks.
    minor: set[str] = set()
    what, before, place, where = "other", None, None, None
    title_before, visibility = None, None
    document_id = arguments.get(way.read.id_param) if way else None
    if document_id and text is None and title is not None and known:
        _, title_now, place, where = await _read_before(link, way, document_id)
        # Without one it is no document, or nobody can say what it is called now.
        if title_now is not None:
            what = "change"
            title_before = title_now if title != title_now else None
            minor.add(way.read.id_param)
    elif text is not None and document_id:
        what = "change"
        before, title_now, place, where = await _read_before(link, way, document_id)
        title_before = title_now if title and title != title_now else None
        title = title or title_now
        if known:
            if before is None and arguments.get(_MODE, "replace") != "replace":
                raise McpSourceError("tool_fails", "The text to change cannot be read.")
            text = _put_into(before or "", arguments, text)
            arguments = _set_apart(arguments, text_param)
            if before is not None:
                minor |= {way.read.id_param, _MODE, _FIND}
    elif text is not None and title is not None:
        what = "new"
        if way and way.pick and arguments.get(way.pick.param):
            parts = {one["id"]: one["name"] for one in await list_parts(link, way)}
            place = parts.get(arguments[way.pick.param])
            used |= {way.pick.param} if place else set()
    if what == "other":
        text, title, used, place, where = None, None, set(), None, None
    elif known:
        minor |= {*_LOOKS, *(["format"] if arguments.get("format") == "markdown" else [])}
        visibility = _get_visibility(tool, arguments, what)
        used |= {_PUBLISH} if visibility else set()
    wish = tool.integration.wish
    return Prepared(
        tool,
        arguments,
        {
            "source": {
                "id": str(tool.integration.source_id),
                "name": wish.name,
                "image": wish.image,
            },
            "account": tool.credential.account_label,
            "whose": wish.whose,
            "what": what,
            "tool": tool.name,
            "title": title,
            "title_before": title_before,
            "visibility": visibility,
            "place": place,
            "where": where,
            "text": text,
            "before": before,
            "values": [
                {
                    "name": name,
                    "value": value
                    if isinstance(value, str)
                    else json.dumps(value, ensure_ascii=False),
                    "minor": name in minor,
                }
                for name, value in arguments.items()
                if name not in used
            ],
        },
    )


def _find_link(answer: Any) -> str | None:
    found = (get_field(answer, path) for path in _LINKS)
    return next((one for one in found if one and one.startswith("https://")), None)


@asynccontextmanager
async def _in_the_activity_log(name: str, user: User) -> AsyncIterator[None]:
    """As what an AI tool writes, which is there as the request that it is."""
    started, problem = time.monotonic(), "unknown"
    try:
        yield
        problem = None
    finally:
        await record_call(
            user_id=user.id,
            tenant_id=user.tenant_id,
            source="web",
            action="write_to_service",
            target=name,
            problem=problem,
            duration_ms=round((time.monotonic() - started) * 1000),
        )


async def write_now(prepared: Prepared, link: McpLink, user: User) -> Prepared:
    """Where the administrator has cognee write without asking.

    Raises:
        PermissionDeniedError: If the user may only read in the team.
        McpSourceError: If the service refuses it, or cannot be reached.
    """
    await require_write_access(user, user.tenant_id)
    name = prepared.tool.integration.wish.name
    try:
        async with _in_the_activity_log(name, user):
            answer = await link.call(prepared.tool.name, prepared.arguments)
    except McpSourceError as error:
        state = _state_after(error)
        if state == "unknown":
            return replace(prepared, state=state, answer=error.message)
        raise
    await record_source_event("write_done", name, user)
    return replace(prepared, state="done", href=_find_link(answer), answer=str(answer))


def _state_after(error: McpSourceError) -> str:
    """Of one that was sent. Without an answer nobody knows whether it was carried out."""
    return "unknown" if error.error_code in ("no_answer", "not_mcp") else "refused"


async def keep(
    user: User,
    session_id: str,
    turn_id: str,
    dataset_id: UUID,
    turn: dict[str, Any],
    prepared: list[Prepared],
) -> None:
    """``turn`` has the "question", "at" and "found"."""
    now = datetime.now(timezone.utc)
    async with get_relational_engine().get_async_session() as session:
        session.add_all(
            McpWrite(
                id=uuid4(),
                source_id=one.tool.integration.source_id,
                credential_id=one.tool.credential.id,
                user_id=user.id,
                session_id=session_id,
                turn_id=turn_id,
                dataset_id=dataset_id,
                tool=one.tool.name,
                arguments=one.arguments,
                turn=turn,
                # In the order in which they were asked for.
                shown={**one.shown, "at": place},
                state=one.state,
                href=one.href,
                asked_at=now,
                decided_at=None if one.state == "waiting" else now,
            )
            for place, one in enumerate(prepared)
        )
        await session.commit()


async def list_of_session(user_id: UUID, session_id: str) -> dict[str, list[McpWrite]]:
    """The writes of each turn, in the order they were asked for."""
    async with get_relational_engine().get_async_session() as session:
        rows = await session.scalars(
            select(McpWrite).where(McpWrite.user_id == user_id, McpWrite.session_id == session_id)
        )
        turns: dict[str, list[McpWrite]] = {}
        for row in sorted(rows, key=lambda row: (row.asked_at, row.shown["at"])):
            turns.setdefault(row.turn_id, []).append(row)
    return turns


def _is_elsewhere(row: McpWrite, user: User) -> bool:
    """Whether it goes to the source of a team that ``user`` does not work in now."""
    integration = get_mcp_integration(row.source_id)
    return integration is not None and not integration.is_used_by(user)


def describe(rows: list[McpWrite], user: User, may_write: bool) -> dict[str, Any]:
    """The "writes" of a turn, for its page and who looks at it."""
    return {
        "writes": [
            {
                **row.shown,
                "id": row.id,
                "asked_at": row.asked_at,
                "state": row.state,
                "moved": row.moved,
                "reason": row.reason if row.state == "refused" else None,
                "may_approve": may_write and not _is_elsewhere(row, user),
                # Where to look when nobody knows how it ended.
                "href": row.shown["where"] if row.state == "unknown" else row.href,
            }
            for row in rows
        ],
    }


async def count_waiting(user_ids: list[UUID]) -> dict[tuple[UUID, str], int]:
    """By person and session."""
    async with get_relational_engine().get_async_session() as session:
        rows = await session.execute(
            select(McpWrite.user_id, McpWrite.session_id, func.count())
            .where(McpWrite.user_id.in_(user_ids), McpWrite.state == "waiting")
            .group_by(McpWrite.user_id, McpWrite.session_id)
        )
        return {(user_id, session_id): count for user_id, session_id, count in rows}


async def forget_session(user_id: UUID, session_id: str) -> None:
    """With the conversation goes what still waits in it. The audit record keeps what was done."""
    async with get_relational_engine().get_async_session() as session:
        await session.execute(
            delete(McpWrite).where(McpWrite.user_id == user_id, McpWrite.session_id == session_id)
        )
        await session.commit()


async def settle_interrupted() -> None:
    """At the start of the server: what was being sent when it stopped has no known end."""
    async with get_relational_engine().get_async_session() as session:
        await session.execute(
            update(McpWrite).where(McpWrite.state == "writing").values(state="unknown")
        )
        await session.commit()


async def get_own(write_id: UUID, user: User) -> McpWrite:
    async with get_relational_engine().get_async_session() as session:
        row = await session.get(McpWrite, write_id)
    if row is None or row.user_id != user.id:
        raise EntityNotFoundError(message="There is no such request to write.")
    return row


async def _change(write_id: UUID, **values: Any) -> None:
    async with get_relational_engine().get_async_session() as session:
        await session.execute(update(McpWrite).where(McpWrite.id == write_id).values(**values))
        await session.commit()


async def _claim(row: McpWrite, state: str) -> bool:
    """False when somebody was faster, or it was decided before."""
    async with get_relational_engine().get_async_session() as session:
        claimed = await session.execute(
            update(McpWrite)
            .where(McpWrite.id == row.id, McpWrite.state.in_(_OPEN))
            .values(state=state, moved=False, decided_at=datetime.now(timezone.utc))
        )
        await session.commit()
        return claimed.rowcount == 1


async def reject(row: McpWrite, user: User) -> bool:
    if not await _claim(row, "rejected"):
        return False
    await record_source_event("write_rejected", row.shown["source"]["name"], user)
    return True


async def approve(row: McpWrite, user: User) -> bool:
    """Send it. False when it was decided already, and then nothing is done.

    Raises:
        PermissionDeniedError: If the user may only read in the team now, or works in another one
            than that of the source. It waits on, to be rejected, or approved once they may.
        Exception: If a text could not be made anew for what stands there now. It waits again.
    """
    await require_write_access(user, user.tenant_id)
    if _is_elsewhere(row, user):
        raise PermissionDeniedError(
            message="This data source belongs to another team. Work in that team to approve it."
        )
    if not await _claim(row, "writing"):
        return False
    sent = False
    try:
        integration = get_mcp_integration(row.source_id)
        credential = integration and integration.is_on and await integration.get_credential(user)
        may_write = (
            is_connected(credential)
            and credential.id == row.credential_id
            and row.tool in integration.wish.tools
            and get_reach(integration, credential) == "write"
        )
        if not may_write:
            await _change(row.id, state="refused", reason=None)
            return True
        async with integration.open_account(credential) as link:
            fresh = await _look_again(row, integration, link)
            if fresh is not None:
                await _change(row.id, state="waiting", moved=True, decided_at=None, **fresh)
                return True
            await record_source_event("write_approved", integration.wish.name, user)
            sent = True
            async with _in_the_activity_log(integration.wish.name, user):
                answer = await link.call(row.tool, row.arguments)
        await _change(row.id, state="done", href=_find_link(answer))
    except McpSourceError as error:
        # What was not sent changed nothing there.
        state = _state_after(error) if sent else "refused"
        said = error.message if sent and error.error_code == "tool_fails" else None
        await _change(row.id, state=state, reason=said)
    except BaseException:
        await _change(row.id, state="unknown" if sent else "waiting")
        raise
    return True


async def _look_again(
    row: McpWrite, integration: McpIntegration, link: McpLink
) -> dict[str, Any] | None:
    """The write anew when what stands there is not what the person saw."""
    before, only_title = row.shown["before"], row.shown["text"] is None
    if row.shown["what"] != "change" or (before is None and not only_title):
        return None
    way, known = await _find_way(integration, link)
    if way is None:
        raise McpSourceError("tool_fails", "The text to change cannot be read any more.")
    now, title_now, *_ = await _read_before(link, way, row.arguments[way.read.id_param])
    if only_title:
        return _look_at_title(row, title_now)
    # One that was kept before titles were compared has none.
    title_seen = row.shown.get("title_before")
    title_before = title_now if title_seen and title_now else title_seen
    if now == before and title_before == title_seen:
        return None
    if now is None:
        raise McpSourceError("tool_fails", "The text to change cannot be read any more.")
    arguments = dict(row.arguments)
    text_param = _first(arguments, _TEXTS)
    if now == before:
        text = row.shown["text"]
    elif known and arguments.get(_MODE, "replace") != "replace":
        text = _put_into(now, arguments, arguments[text_param])
    else:
        text = await _write_anew(before, row.shown["text"], now)
        arguments[text_param] = text
    title_before = None if title_before == row.shown["title"] else title_before
    shown = {**row.shown, "before": now, "text": text, "title_before": title_before}
    return {"arguments": arguments, "shown": shown}


def _look_at_title(row: McpWrite, title_now: str | None) -> dict[str, Any] | None:
    """As ``_look_again``, of a write that changes the title and no text."""
    title = row.shown["title"]
    if title_now is None:
        raise McpSourceError("tool_fails", "The title to change cannot be read any more.")
    if title_now == (row.shown["title_before"] or title):
        return None
    title_before = title_now if title_now != title else None
    return {"shown": {**row.shown, "title_before": title_before}}


async def _write_anew(before: str, wanted: str, now: str) -> str:
    from cognee.infrastructure.llm.LLMGateway import LLMGateway
    from cognee.infrastructure.llm.pipeline_stage import pipeline_stage
    from cognee.infrastructure.llm.prompts import read_query_prompt

    parts = {"BEFORE": before, "WANTED": wanted, "NOW": now}
    with pipeline_stage("query"):
        return await LLMGateway.acreate_structured_output(
            text_input="\n\n".join(f"<{name}>\n{text}\n</{name}>" for name, text in parts.items()),
            system_prompt=read_query_prompt("write_anew_system.txt"),
            response_model=str,
        )
