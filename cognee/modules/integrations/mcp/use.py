"""The tools of the connected MCP servers that somebody may use: cognee while it answers them, or
an AI tool of theirs through cognee's own MCP server.

A tool that writes needs the administrator, who allows writing at the source, and whoever connected
the account. An AI tool also needs to be allowed to write in cognee.
"""

from dataclasses import dataclass
from typing import Any
from uuid import UUID

from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.modules.call_log.current_call import note_call
from cognee.modules.integrations.models.IntegrationCredential import IntegrationCredential
from cognee.modules.notifications.tools import describe_tool
from cognee.modules.users.connections.credential import current_credential
from cognee.modules.users.exceptions import PermissionDeniedError
from cognee.modules.users.models import User
from cognee.modules.users.team_access.levels import require_write_access, via_mcp
from cognee.shared.logging_utils import get_logger

from .accounts import get_reach, list_visible
from .errors import McpSourceError
from .integration import McpIntegration, is_connected, record_source_event
from .link import McpLink
from .wish import only_reads

logger = get_logger("mcp_use")


@dataclass(frozen=True)
class UsableTool:
    integration: McpIntegration
    credential: IntegrationCredential
    # As ``describe_tool`` gives it, and as the server itself does.
    about: dict[str, Any]
    schema: dict[str, Any]
    writes: bool

    @property
    def name(self) -> str:
        return self.about["name"]


async def _may_write_from_here(user: User) -> bool:
    """A page of cognee may. Of an AI tool or a key it depends on what that was given."""
    if current_credential.get() is None and not via_mcp.get():
        return True
    try:
        await require_write_access(user, user.tenant_id)
    except PermissionDeniedError:
        return False
    return True


async def list_accounts(user: User) -> list[tuple[McpIntegration, IntegrationCredential]]:
    """The connected accounts ``user`` works with whose source offers tools, by name."""
    accounts = []
    for one in await list_visible(user):
        credential = await one.get_credential(user) if one.wish.tools else None
        if is_connected(credential):
            accounts.append((one, credential))
    return sorted(accounts, key=lambda account: account[0].wish.name.casefold())


async def _list_of(
    integration: McpIntegration, credential: IntegrationCredential, link: McpLink, may_write: bool
) -> list[UsableTool]:
    may_write = may_write and get_reach(integration, credential) == "write"
    tools = []
    for tool in await link.list_tools():
        about = describe_tool(tool)
        writes = not only_reads(about, integration.wish)
        if about["name"] in integration.wish.tools and (may_write or not writes):
            schema = tool.get("inputSchema") or {}
            tools.append(UsableTool(integration, credential, about, schema, writes))
    return tools


async def list_tools(user: User) -> list[UsableTool]:
    """All that ``user`` may use now. Of a server that does not answer there are none."""
    may_write = await _may_write_from_here(user)
    tools = []
    for integration, credential in await list_accounts(user):
        try:
            async with integration.open_account(credential) as link:
                tools += await _list_of(integration, credential, link, may_write)
        except McpSourceError:
            logger.warning("The tools of %s are left out", integration.provider, exc_info=True)
    return tools


async def call_for_ai_tool(
    user: User, source_id: UUID, name: str, arguments: dict[str, Any], *, writes: bool
) -> Any:
    """Call a tool for an AI tool, which asks its person itself before it writes.

    Raises:
        EntityNotFoundError: If the user may not use such a tool.
        McpSourceError: If it does not run, or was called as one that only reads and writes.
    """
    accounts = await list_accounts(user)
    account = next((one for one in accounts if one[0].source_id == source_id), None)
    if account is None:
        raise EntityNotFoundError(message="There is no such data source.")
    integration, credential = account
    note_call(target=integration.wish.name)
    may_write = await _may_write_from_here(user)
    async with integration.open_account(credential) as link:
        tools = await _list_of(integration, credential, link, may_write)
        tool = next((one for one in tools if one.name == name), None)
        if tool is None:
            raise EntityNotFoundError(message="There is no such tool that you may use.")
        if tool.writes != writes:
            raise McpSourceError(
                "tool_fails",
                f"{name} {'writes' if tool.writes else 'only reads'}: call it as such.",
            )
        answer = await link.call(name, arguments)
    if tool.writes:
        await record_source_event("write_done", integration.wish.name, user)
    return answer
