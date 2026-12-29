"""What the team lets the caller do through MCP (API mode).

The owner and admins of a team set it in the web UI: off, read, read and write, or managing
the team as well ("admin", for the owner and admins only). The API enforces it on every
request of this server, which ``label_request`` marks. ``AccessMiddleware``
asks before the tool runs, so that a tool which answers first and writes later (``remember`` in the
background) says no at once, and a refused tool leaves nothing half done.

Direct mode has no teams to set a limit.
"""

from collections.abc import Callable

import httpx
from fastmcp.exceptions import ToolError
from fastmcp.server.middleware import Middleware

# The tools that change nothing of the team. select_team is one: it is how to leave a team that
# has MCP switched off. Every other tool counts as writing, a new one included.
# cognee/modules/users/team_access/mcp_tools.py shows the same list in the web UI.
READ_TOOLS = frozenset(
    {
        "recall",
        "code_search",
        "list_datasets",
        "list_documents",
        "read_document",
        "cognify_status",
        "list_sessions",
        "get_session",
        "list_teams",
        "select_team",
        # A system account's own keys, which the API allows account by account.
        "list_own_keys",
        "issue_own_key",
        "revoke_own_key",
        "list_service_tools",
        "read_from_service",
    }
)
# The tools that manage the team: they need the "admin" scope. share_dataset is one, because it
# shares with the whole team; taking that back (unshare_dataset) is only a write. Those about
# accounts are for the server's administrators besides, which the API checks.
ADMIN_TOOLS = frozenset(
    {
        "list_team_members",
        "add_team_member",
        "remove_team_member",
        "share_dataset",
        "list_join_requests",
        "approve_join_request",
        "reject_join_request",
        "list_access_requests",
        "approve_access_request",
        "reject_access_request",
        "list_account_requests",
        "approve_account",
        "reject_account",
        "list_system_accounts",
        "create_system_account",
        "issue_system_account_key",
        "revoke_system_account_key",
    }
)
_ALWAYS = frozenset({"list_teams", "select_team"})
# The search transform. call_tool runs the named tool, which is checked itself.
_PROXY_TOOLS = frozenset({"search_tools", "call_tool"})


class AccessMiddleware(Middleware):
    """Refuse the tools the caller's MCP scope leaves out. Added after ``CallLogMiddleware``.

    ``get_client`` returns the client of the API, or None in direct mode.
    """

    def __init__(self, get_client: Callable) -> None:
        self._get_client = get_client

    async def on_call_tool(self, context, call_next):
        client = self._get_client()
        tool = context.message.name
        if client is not None and tool not in _PROXY_TOOLS | _ALWAYS:
            try:
                scope = await client.get_mcp_scope()
            except httpx.HTTPStatusError as error:
                if error.response.status_code != 403:
                    raise
                # The account waits for approval, was rejected, or is in no team.
                raise ToolError(str(error)) from error
            if scope == "off":
                raise ToolError(
                    "MCP is switched off for you in this team. The team's owner and admins can "
                    "change that. list_teams and select_team still work."
                )
            if scope == "read" and tool not in READ_TOOLS:
                raise ToolError(
                    f"{tool} changes data, and you may only read in this team through MCP. The "
                    "team's owner and admins can change that, or, when it is this connection "
                    "that only reads, make another one in the web UI."
                )
            if scope != "admin" and tool in ADMIN_TOOLS:
                raise ToolError(
                    f"{tool} manages the team, and MCP has no admin scope for you in it. The "
                    "team's owner can give it to the owner and admins."
                )
        return await call_next(context)
