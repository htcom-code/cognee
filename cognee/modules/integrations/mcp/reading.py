"""Getting documents with the tools an administrator chose for it."""

from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Any

from cognee.modules.notifications.tools import get_field, get_rows

from .errors import McpSourceError
from .link import McpLink
from .wish import Bring, ByMark, BySkipping, NoMore

_TRIED = 3
_SHOWN_CHARACTERS = 300


@dataclass(frozen=True)
class Listed:
    id: str
    title: str
    changed_at: str | None


def _read_rows(answer: Any, id_at: str, *others: str | None) -> list[tuple[str | None, ...]]:
    """An entry without an id is not one that is gone: then the place is wrong, or it changed."""
    rows = list(get_rows(answer, id_at, *others)) if answer not in ({}, []) else []
    if any(row[0] is None for row in rows):
        raise McpSourceError("tool_fails", f"There is no {id_at} in what the tool gave back.")
    return rows


async def _pages(link: McpLink, bring: Bring, arguments: dict[str, str]) -> AsyncIterator[Any]:
    more = bring.list.more
    skipped, mark = 0, None
    while True:
        values = dict(arguments)
        if isinstance(more, BySkipping):
            values[more.skip_param] = str(skipped)
            if more.size_param:
                values[more.size_param] = str(more.size)
        elif mark is not None:
            values[more.mark_param] = mark
        answer = await link.call(bring.list.tool, values)
        yield answer
        if isinstance(more, NoMore):
            return
        if isinstance(more, ByMark):
            mark, before = get_field(answer, more.mark_at), mark
            if not mark or mark == before:
                return
        else:
            skipped += len(_read_rows(answer, bring.list.id_at))


async def iterate_documents(
    link: McpLink, bring: Bring, part: str | None = None
) -> AsyncIterator[Listed]:
    """Those of ``part``, one that ``list_parts`` gave, or all. Each once."""
    arguments = dict(bring.list.fixed)
    if part is not None:
        arguments[bring.pick.param] = part
    seen: set[str] = set()
    async for answer in _pages(link, bring, arguments):
        rows = _read_rows(answer, bring.list.id_at, bring.list.title_at, bring.list.changed_at)
        fresh = {row[0]: row for row in rows if row[0] not in seen}
        # The end, also of a server that gives the same again and again.
        if not fresh:
            return
        seen |= fresh.keys()
        for id_, title, changed_at in fresh.values():
            yield Listed(id_, title or id_, changed_at)


async def read_text(link: McpLink, bring: Bring, document_id: str) -> str | None:
    """None when there is no text at its place, as in an empty document."""
    answer = await link.call(
        bring.read.tool, {**bring.read.fixed, bring.read.id_param: document_id}
    )
    return get_field(answer, bring.read.text_at)


async def list_parts(link: McpLink, bring: Bring) -> list[dict[str, str]]:
    """What one can choose from. Asked for page by page where it takes what the list takes."""
    pick = bring.pick
    tools = {tool["name"]: tool for tool in await link.list_tools()}
    params = ((tools.get(pick.tool) or {}).get("inputSchema") or {}).get("properties") or {}
    more = bring.list.more
    skips = isinstance(more, BySkipping) and more.skip_param in params
    parts: dict[str, str] = {}
    while True:
        values = {}
        if skips:
            values[more.skip_param] = str(len(parts))
            if more.size_param in params:
                values[more.size_param] = str(more.size)
        rows = _read_rows(await link.call(pick.tool, values), pick.id_at, pick.name_at)
        fresh = {id_: name or id_ for id_, name in rows if id_ not in parts}
        parts |= fresh
        if not fresh or not skips:
            return [{"id": id_, "name": name} for id_, name in parts.items()]


async def try_out(link: McpLink, bring: Bring) -> list[dict[str, str | None]]:
    """The beginning of the first few documents."""
    tried = []
    documents = iterate_documents(link, bring)
    async for one in documents:
        text = await read_text(link, bring, one.id)
        tried.append(
            {
                "title": one.title,
                "changed_at": one.changed_at,
                "start": (text or "")[:_SHOWN_CHARACTERS],
            }
        )
        if len(tried) == _TRIED:
            break
    await documents.aclose()
    if tried and not any(one["start"] for one in tried):
        raise McpSourceError(
            "tool_fails", f"There is no {bring.read.text_at} in what {bring.read.tool} gave back."
        )
    return tried
