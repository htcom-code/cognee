"""The requests the call log records: what a person does, not what a page reads.

A request is known by its route alone, never by what the client says about itself, so a
client cannot keep an action out of the log.
"""

import re
from uuid import UUID

# The team of these is the one that managing it ended a share for, if any.
SHARE_ACTIONS = frozenset({"share_dataset", "unshare_dataset"})
# The team of these is the one in the path, which need not be the one the caller works in.
MEMBER_ACTIONS = frozenset(
    {
        "add_team_member",
        "remove_team_member",
        "change_member_access",
        "change_team_mcp",
        "change_team_llm",
        "change_team_requests",
        "accept_team_request",
        "reject_team_request",
        "request_access",
        "withdraw_access_request",
        "accept_access_request",
        "reject_access_request",
    }
)

ACTIONS: dict[tuple[str, str], str] = {
    ("POST", "/search"): "search",
    ("POST", "/recall"): "recall",
    ("POST", "/conversations/ask"): "search",
    ("POST", "/responses"): "responses",
    ("DELETE", "/search/history"): "delete_search_history",
    ("POST", "/add"): "add",
    ("POST", "/remember"): "remember",
    ("POST", "/remember/entry"): "remember_session_entry",
    ("POST", "/cognify"): "cognify",
    ("POST", "/memify"): "memify",
    ("POST", "/improve"): "improve",
    ("PATCH", "/update"): "update",
    ("POST", "/forget"): "forget",
    ("DELETE", "/delete"): "delete_data",
    ("DELETE", "/sessions/{session_id}"): "delete_session",
    ("DELETE", "/conversations/{conversation_id}"): "delete_session",
    ("POST", "/datasets"): "create_dataset",
    ("DELETE", "/datasets"): "delete_all_datasets",
    ("DELETE", "/datasets/{dataset_id}"): "delete_dataset",
    ("DELETE", "/datasets/{dataset_id}/data/{data_id}"): "delete_data",
    ("POST", "/permissions/datasets/{principal_id}"): "share_dataset",
    ("DELETE", "/permissions/datasets/{principal_id}"): "unshare_dataset",
    ("PUT", "/permissions/datasets/{dataset_id}/sharing"): "share_dataset",
    ("POST", "/permissions/tenants"): "create_team",
    ("POST", "/permissions/tenants/select"): "select_team",
    ("POST", "/permissions/tenants/{tenant_id}/users"): "add_team_member",
    ("POST", "/permissions/tenants/{tenant_id}/new-members"): "add_team_member",
    ("POST", "/permissions/users/{user_id}/tenants"): "add_team_member",
    ("DELETE", "/permissions/tenants/{tenant_id}/users/{user_id}"): "remove_team_member",
    ("PATCH", "/permissions/tenants/{tenant_id}/users/{user_id}/access"): "change_member_access",
    ("PUT", "/permissions/tenants/{tenant_id}/mcp"): "change_team_mcp",
    ("PUT", "/permissions/tenants/{tenant_id}/llm"): "change_team_llm",
    ("PUT", "/permissions/tenants/{tenant_id}/requests"): "change_team_requests",
    ("POST", "/permissions/tenants/{tenant_id}/requests/{request_id}/accept"): (
        "accept_team_request"
    ),
    ("POST", "/permissions/tenants/{tenant_id}/requests/{request_id}/reject"): (
        "reject_team_request"
    ),
    ("POST", "/permissions/tenants/{tenant_id}/my-access/requests"): "request_access",
    ("DELETE", "/permissions/tenants/{tenant_id}/my-access/requests/{request_id}"): (
        "withdraw_access_request"
    ),
    ("POST", "/permissions/tenants/{tenant_id}/access-requests/{request_id}/accept"): (
        "accept_access_request"
    ),
    ("POST", "/permissions/tenants/{tenant_id}/access-requests/{request_id}/reject"): (
        "reject_access_request"
    ),
    ("POST", "/account/request"): "request_account",
    ("POST", "/account/team-requests"): "request_team",
    ("DELETE", "/account/team-requests/{request_id}"): "withdraw_team_request",
    ("POST", "/accounts/{user_id}/approve"): "approve_account",
    ("POST", "/accounts/{user_id}/reject"): "reject_account",
    ("POST", "/accounts/{user_id}/block"): "block_account",
    ("POST", "/system-accounts"): "create_system_account",
    ("PATCH", "/system-accounts/{account_id}"): "change_system_account",
    ("DELETE", "/system-accounts/{account_id}"): "delete_system_account",
    ("POST", "/system-accounts/{account_id}/keys"): "issue_system_account_key",
    ("DELETE", "/system-accounts/{account_id}/keys/{key_id}"): "revoke_system_account_key",
    ("PUT", "/accounts/{user_id}/administrator"): "name_administrator",
    ("DELETE", "/accounts/{user_id}/administrator"): "remove_administrator",
    ("POST", "/permissions/capabilities/{principal_id}"): "grant_capability",
    ("DELETE", "/permissions/capabilities/{principal_id}"): "revoke_capability",
    ("POST", "/permissions/roles"): "create_role",
    ("DELETE", "/permissions/roles/{role_id}"): "delete_role",
    ("POST", "/permissions/users/{user_id}/roles"): "add_role_member",
    ("DELETE", "/permissions/users/{user_id}/roles"): "remove_role_member",
    ("POST", "/skills"): "add_skill",
    ("DELETE", "/skills/{skill_id}"): "delete_skill",
    ("POST", "/ontologies"): "add_ontology",
    ("DELETE", "/ontologies/{ontology_key}"): "delete_ontology",
    ("POST", "/auth/api-keys"): "create_api_key",
    ("DELETE", "/auth/api-keys/{api_key_id}"): "delete_api_key",
    ("POST", "/connections/keys"): "ask_for_key",
    ("PATCH", "/connections/{connection_id}"): "change_connection",
    ("DELETE", "/connections/{connection_id}"): "end_connection",
    ("DELETE", "/connections/everybody/{connection_id}"): "end_connection",
    ("POST", "/connections/requests/{request_id}/key"): "collect_key",
    ("DELETE", "/connections/requests/{request_id}"): "close_connection_request",
    ("POST", "/connections/requests/{request_id}/approve"): "approve_connection",
    ("POST", "/connections/requests/{request_id}/reject"): "reject_connection",
    ("PUT", "/connections/methods/{method}"): "change_connection_method",
    ("POST", "/connections/consent/allow"): "allow_tool",
    ("PUT", "/notifications/events/{event}"): "change_notifications",
    ("POST", "/notifications/tools"): "try_notifications",
    ("POST", "/notifications/test"): "try_notifications",
    ("POST", "/notifications/read"): "try_notifications",
    ("PUT", "/notifications/ways"): "save_notification_way",
    ("DELETE", "/notifications/ways/{way_id}"): "remove_notification_way",
    ("POST", "/notifications/failures/{failure_id}/retry"): "send_notification_again",
    ("PUT", "/mail"): "change_mail_settings",
    ("POST", "/mail/test"): "send_test_mail",
    ("PUT", "/contact"): "change_contact",
    ("PUT", "/login-settings/providers/{provider}"): "change_login_settings",
    ("DELETE", "/login-settings/providers/{provider}"): "change_login_settings",
    ("POST", "/login-settings/providers/{provider}/check"): "check_login_settings",
    ("PUT", "/login-settings/sign-up"): "change_login_settings",
    ("PUT", "/login-settings/allowed"): "change_login_settings",
    ("PUT", "/auth/password"): "change_password",
    ("PUT", "/records/keeping"): "change_keeping",
    ("POST", "/backups"): "start_backup",
    ("PUT", "/backups/settings"): "change_backup_settings",
    ("POST", "/settings"): "change_settings",
    ("PUT", "/conversations/usage/price"): "change_settings",
    ("PATCH", "/users/me"): "change_account",
    ("PATCH", "/users/{id}"): "change_account",
    ("DELETE", "/users/{id}"): "delete_account",
    ("POST", "/agents/create"): "create_agent",
    ("DELETE", "/agents/{agent_id}"): "delete_agent",
    ("PUT", "/datasets/{dataset_id}/schema"): "change_dataset_schema",
    ("PATCH", "/datasets/{dataset_id}/schema"): "change_dataset_schema",
    ("POST", "/datasets/{dataset_id}/sparql"): "query_dataset",
    ("POST", "/conflicts/{conflict_id}/resolve"): "resolve_conflict",
    ("POST", "/integrations/{provider}/authorize"): "connect_integration",
    ("DELETE", "/integrations/{provider}/connection"): "disconnect_integration",
    ("POST", "/integrations/{provider}/sync"): "sync_integration",
    ("POST", "/integrations/mcp/cards/{source_id}/account"): "connect_integration",
    ("DELETE", "/integrations/mcp/cards/{source_id}/account"): "disconnect_integration",
    ("POST", "/integrations/mcp/tools/read"): "read_from_service",
    ("POST", "/integrations/mcp/tools/write"): "write_to_service",
    ("POST", "/sync"): "sync",
}


def route_pattern(path: str) -> re.Pattern[str]:
    """Matches the request paths of a route below /api/v1, as "/datasets/{dataset_id}"."""
    return re.compile("/api/v1" + re.sub(r"{(\w+)}", r"(?P<\1>[^/]+)", path) + "/?")


_ROUTES = [(method, route_pattern(path), action) for (method, path), action in ACTIONS.items()]


def find_action(method: str, path: str) -> tuple[str, dict[str, UUID]] | None:
    """The action of a request and the ids in its path, or None when it is not recorded."""
    for route_method, pattern, action in _ROUTES:
        if route_method == method and (match := pattern.fullmatch(path)):
            ids = {}
            for name, value in match.groupdict().items():
                try:
                    ids[name] = UUID(value)
                except ValueError:
                    continue
            return action, ids
    return None
