"""What an administrator writes about an MCP server, kept and handed out as the screens write it."""

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

SignIn = Literal["browser", "key", "none"]
Whose = Literal["team", "each"]
Reach = Literal["read", "write"]


class _Written(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    def to_json(self) -> dict[str, Any]:
        return self.model_dump(mode="json", by_alias=True)


class BySkipping(_Written):
    how: Literal["skip"]
    skip_param: str
    size_param: str | None
    size: int = Field(ge=1)


class ByMark(_Written):
    how: Literal["mark"]
    mark_param: str
    mark_at: str


class NoMore(_Written):
    """Nobody knows whether the list is whole, so nothing is taken for deleted."""

    how: Literal["none"]


class ListCall(_Written):
    tool: str
    fixed: dict[str, str]
    id_at: str
    title_at: str
    # None: every document is read each time.
    changed_at: str | None
    more: Annotated[BySkipping | ByMark | NoMore, Field(discriminator="how")]


class ReadCall(_Written):
    tool: str
    fixed: dict[str, str]
    id_param: str
    text_at: str


class Pick(_Written):
    """What people choose from, such as folders. ``param`` is one of the tool that lists."""

    tool: str
    id_at: str
    name_at: str
    param: str


class Bring(_Written):
    """Which tools give the documents, and where in their answers things stand.

    A place is a path as in ``notifications/tools.py``.
    """

    list: ListCall
    read: ReadCall
    pick: Pick | None

    def tools(self) -> set[str]:
        return {self.list.tool, self.read.tool, *([self.pick.tool] if self.pick else [])}

    def is_complete(self) -> bool:
        needed = [self.list.tool, self.list.id_at, self.list.title_at]
        needed += [self.read.tool, self.read.id_param, self.read.text_at]
        if self.pick:
            needed += [self.pick.tool, self.pick.id_at, self.pick.name_at, self.pick.param]
        if isinstance(self.list.more, ByMark):
            needed += [self.list.more.mark_param, self.list.more.mark_at]
        if isinstance(self.list.more, BySkipping):
            needed.append(self.list.more.skip_param)
        return all(needed)


class McpWish(_Written):
    name: str
    # An address of ours, or a picture as a data address while it is new.
    image: str | None
    address: str
    sign_in: SignIn
    whose: Whose
    team_id: str | None
    reach: Reach
    # cognee asks before it writes there for an answer in the web UI.
    asks: bool
    tools: list[str]
    # Tools that do not say whether they write, and an administrator says that they only read.
    said_reads: list[str]
    bring: Bring | None

    def account_of(self) -> tuple[str, str, str, str | None]:
        """What an account at it hangs on."""
        return self.address, self.sign_in, self.whose, self.team_id


def only_reads(tool: dict[str, Any], wish: McpWish) -> bool:
    """``tool`` as ``describe_tool`` gives it. What says nothing of itself counts as writing."""
    if tool["reads"] is None:
        return tool["name"] in wish.said_reads
    return tool["reads"]
