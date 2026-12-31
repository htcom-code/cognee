"""What a tool of an MCP server is given, and what is read from its answer."""

import re
from collections.abc import Iterator
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from cognee.modules.users.models import User

from .events import DECIDED
from .mail import get_link_address
from .models import Notice
from .texts import Message, say, write_message

Word = Literal["title", "text", "link", "team", "person", "ticket", "decision", "notice", "fixed"]


class _Stored(BaseModel):
    """Kept and handed out as the screens write it."""

    model_config = ConfigDict(populate_by_name=True)

    def to_json(self) -> dict[str, Any]:
        return self.model_dump(by_alias=True, exclude_none=True)


class Fill(_Stored):
    """``value`` is what was typed, for "fixed"."""

    source: Word = Field(alias="from")
    value: str | None = None


class ToolCall(_Stored):
    tool: str
    fills: dict[str, Fill]


class ReadCall(ToolCall):
    """How the answers in a ticket are read, and where to say that one was not counted."""

    email_at: str = Field(alias="emailAt")
    text_at: str = Field(alias="textAt")
    tell: ToolCall


_DELETING = {"delete", "remove", "destroy", "purge", "erase", "trash"}


def sounds_deleting(name: str) -> bool:
    """By the words of a name such as ``delete_document`` or ``deleteDocument``."""
    words = re.findall(r"[A-Z]?[a-z]+|[A-Z]+(?![a-z])", name)
    return not _DELETING.isdisjoint(word.lower() for word in words)


def _deletes(tool: dict[str, Any]) -> bool:
    """``destructiveHint`` only counts where it is false.

    Servers also set it for tools that edit, as MCP has it, and it is true where one says nothing.
    """
    says = tool.get("annotations") or {}
    if says.get("readOnlyHint") or says.get("destructiveHint") is False:
        return False
    return sounds_deleting(tool["name"])


def describe_tool(tool: dict[str, Any]) -> dict[str, Any]:
    schema = tool.get("inputSchema") or {}
    required = schema.get("required") or []
    return {
        "name": tool["name"],
        "about": tool.get("description"),
        # None when the tool does not say.
        "reads": (tool.get("annotations") or {}).get("readOnlyHint"),
        "deletes": _deletes(tool),
        "params": [
            {"name": name, "required": name in required, "about": param.get("description")}
            for name, param in (schema.get("properties") or {}).items()
        ],
    }


def fill(call: ToolCall, words: dict[str, str]) -> dict[str, str]:
    return {
        name: (one.value or "") if one.source == "fixed" else words.get(one.source, "")
        for name, one in call.fills.items()
    }


async def _write_words(
    call: ToolCall, message: Message, how_to: str, team: str | None, person: str
) -> dict[str, str]:
    """A tool that has no place for the title or the link gets them within the text."""
    link = await get_link_address() + message.path
    uses = {one.source for one in call.fills.values()}
    parts = [
        None if "title" in uses else message.title,
        message.text,
        None if "link" in uses else link,
        how_to,
    ]
    return {
        "title": message.title,
        "text": "\n\n".join(part for part in parts if part),
        "link": link,
        "team": team or "",
        "person": person,
    }


async def write_words(
    call: ToolCall, notice: Notice, language: str, *, asks: bool
) -> dict[str, str]:
    """``asks`` adds how to decide with an answer, where answers are read."""
    how_to = ""
    if asks and notice.event in DECIDED:
        own = {"datasetRequest": "howToDataset", "sourceRequest": "howToSource"}
        how_to = say(language, f"ticket.{own.get(notice.event, 'howTo')}")
    return await _write_words(
        call,
        write_message(notice, language),
        how_to,
        notice.details["team"],
        notice.details["person"],
    )


async def write_test_words(
    call: ToolCall, language: str, requester: User, *, asks: bool
) -> dict[str, str]:
    message = Message(
        title=say(language, "mails.test.title"),
        text=say(language, "mails.test.text"),
        button="",
        path="/",
        why="",
    )
    how_to = say(language, "ticket.howTo") if asks else ""
    return await _write_words(call, message, how_to, None, requester.email)


def _walk(answer: Any, path: tuple[str, ...] = ()) -> Iterator[tuple[str, str]]:
    """Each value with its path. The items of a list have the path of the list."""
    if isinstance(answer, dict):
        for name, value in answer.items():
            yield from _walk(value, (*path, str(name)))
    elif isinstance(answer, list):
        for value in answer:
            yield from _walk(value, path)
    elif answer is not None:
        yield ".".join(path), str(answer)


def find_fields(answer: Any) -> list[dict[str, str]]:
    """The fields of an answer, each with the first value it has."""
    found: dict[str, str] = {}
    for path, value in _walk(answer):
        found.setdefault(path, value)
    return [{"path": path, "value": value} for path, value in found.items()]


def get_field(answer: Any, path: str) -> str | None:
    return next((value for at, value in _walk(answer) if at == path), None)


def get_rows(answer: Any, *paths: str | None) -> Iterator[tuple[str | None, ...]]:
    """Fields of each entry of a list, such as who wrote a comment and what it says.

    A path that is None is one the caller has no use for: its value is None.
    """
    if isinstance(answer, list):
        for item in answer:
            yield from get_rows(item, *paths)
        return
    if isinstance(answer, dict):
        for name, value in answer.items():
            start = f"{name}."
            if all(path is None or path.startswith(start) for path in paths):
                yield from get_rows(value, *(path and path[len(start) :] for path in paths))
                return
    yield tuple(None if path is None else get_field(answer, path) for path in paths)
