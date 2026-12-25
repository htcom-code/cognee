"""The tools of the MCP server and what each needs, for the web UI.

The MCP server has its own list of the tools that only read (``cognee-mcp/src/access.py``),
because it runs with a released cognee. A test there keeps the two the same.
"""

from typing import Literal

MCP_TOOLS: dict[str, Literal["read", "write"]] = {
    "recall": "read",
    "code_search": "read",
    "list_datasets": "read",
    "cognify_status": "read",
    "list_sessions": "read",
    "get_session": "read",
    "list_teams": "read",
    "select_team": "read",
    "list_team_members": "read",
    "remember": "write",
    "improve": "write",
    "forget": "write",
    "create_dataset": "write",
    "share_dataset": "write",
    "unshare_dataset": "write",
    "create_session": "write",
    "remember_turn": "write",
    "add_feedback": "write",
    "add_team_member": "write",
    "remove_team_member": "write",
}
