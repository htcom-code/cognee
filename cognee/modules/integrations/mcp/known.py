"""How the documents of an MCP server are got: known for some, guessed from the tools for others."""

from typing import Any

from cognee.modules.notifications.tools import get_field

from .link import McpLink
from .wish import Bring, ByMark, BySkipping, ListCall, NoMore, Pick, ReadCall

_OUTLINE = {"list_documents", "list_collections", "fetch"}
_OUTLINE_BRING = Bring(
    list=ListCall(
        tool="list_documents",
        fixed={},
        id_at="document.id",
        title_at="document.title",
        changed_at="document.updatedAt",
        # The most that it gives at once.
        more=BySkipping(how="skip", skip_param="offset", size_param="limit", size=100),
    ),
    read=ReadCall(tool="fetch", fixed={"resource": "document"}, id_param="id", text_at="text"),
    pick=Pick(tool="list_collections", id_at="id", name_at="name", param="collectionId"),
)


def _params(tool: dict[str, Any]) -> set[str]:
    return {one["name"] for one in tool["params"]}


def know(tools: list[dict[str, Any]]) -> str | None:
    """The name of the kind of service, of one that cognee knows."""
    by_name = {tool["name"]: tool for tool in tools}
    if _OUTLINE <= by_name.keys() and {"resource", "id"} <= _params(by_name["fetch"]):
        return "Outline"
    return None


def _named(tools: list[dict[str, Any]], words: tuple[str, ...], required: int):
    """The first that does not write, has such a name, and needs so many values."""
    return next(
        (
            tool
            for word in words
            for tool in tools
            if tool["reads"] is not False
            and word in tool["name"].lower()
            and sum(one["required"] for one in tool["params"]) == required
        ),
        None,
    )


def _guess_more(tool: dict[str, Any]) -> BySkipping | ByMark | NoMore:
    params = _params(tool)
    size = next((one for one in ("limit", "page_size", "pageSize", "size") if one in params), None)
    if "offset" in params:
        return BySkipping(how="skip", skip_param="offset", size_param=size, size=100)
    mark = next((one for one in params if one.lower() in ("cursor", "after", "page_token")), None)
    if mark:
        return ByMark(how="mark", mark_param=mark, mark_at="")
    return NoMore(how="none")


def suggest(tools: list[dict[str, Any]]) -> Bring | None:
    """Complete for a known service. Else a guess with the places left open, or None."""
    if know(tools) == "Outline":
        return _OUTLINE_BRING
    lists = _named(tools, ("list", "search", "find"), 0)
    reads = _named(tools, ("get", "fetch", "read"), 1)
    if lists is None or reads is None:
        return None
    return Bring(
        list=ListCall(
            tool=lists["name"],
            fixed={},
            id_at="",
            title_at="",
            changed_at=None,
            more=_guess_more(lists),
        ),
        read=ReadCall(
            tool=reads["name"],
            fixed={},
            id_param=next(one["name"] for one in reads["params"] if one["required"]),
            text_at="",
        ),
        pick=None,
    )


async def find_account(link: McpLink, known: str | None) -> str | None:
    """Whose sign-in it is, where the service tells."""
    if known != "Outline":
        return None
    answer = await link.call("fetch", {"resource": "user", "id": "current_user"})
    return get_field(answer, "email") or get_field(answer, "name")
