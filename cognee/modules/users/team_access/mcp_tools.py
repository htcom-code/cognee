"""The tools of the MCP server and what each needs, for the web UI.

The MCP server has its own lists of the tools that only read and of those that manage
(``cognee-mcp/src/access.py``), because it runs with a released cognee. A test there keeps
them the same as this one.
"""

from typing import Literal

MCP_TOOLS: dict[str, Literal["read", "write", "admin"]] = {
    "recall": "read",
    "code_search": "read",
    "list_datasets": "read",
    "list_documents": "read",
    "read_document": "read",
    "cognify_status": "read",
    "list_sessions": "read",
    "get_session": "read",
    "list_teams": "read",
    "select_team": "read",
    # For system accounts, each as its administrator allowed.
    "list_own_keys": "read",
    "issue_own_key": "read",
    "revoke_own_key": "read",
    # Of the MCP servers that are data sources.
    "list_service_tools": "read",
    "read_from_service": "read",
    "write_to_service": "write",
    "remember": "write",
    "update_document": "write",
    "improve": "write",
    "forget": "write",
    "create_dataset": "write",
    "unshare_dataset": "write",
    "create_session": "write",
    "remember_turn": "write",
    "add_feedback": "write",
    # Managing the team. share_dataset shares with all of it.
    "share_dataset": "admin",
    "list_team_members": "admin",
    "add_team_member": "admin",
    "remove_team_member": "admin",
    "list_join_requests": "admin",
    "approve_join_request": "admin",
    "reject_join_request": "admin",
    "list_access_requests": "admin",
    "approve_access_request": "admin",
    "reject_access_request": "admin",
    # For server administrators.
    "list_account_requests": "admin",
    "approve_account": "admin",
    "reject_account": "admin",
    "list_system_accounts": "admin",
    "create_system_account": "admin",
    "issue_system_account_key": "admin",
    "revoke_system_account_key": "admin",
}
