"""One check per request against the person's limit, before the route runs.

It fails closed: a request that is not a GET counts as a write unless it is listed here, so a
new route is refused to someone who may only read until somebody decides otherwise.

Managing a team, the level above writing, is not decided here but where every managing action
asks for its capability (``has_grant_permission``): there the team is the one the action is
about, which need not be the one the person works in.
"""

import re

from fastapi import Request

from cognee.modules.call_log.actions import route_pattern
from cognee.modules.users.models import User

from .levels import AccessLimitedError, get_content_level, via_mcp

# What the MCP server needs while MCP is off, to say so and to change to another team.
_ALWAYS = {
    ("GET", "/permissions/mcp"),
    ("GET", "/permissions/tenants/me"),
    ("POST", "/permissions/tenants/select"),
    ("POST", "/activity/calls"),
}

_READ_ROUTES = _ALWAYS | {
    # Searches and questions.
    ("POST", "/search"),
    ("POST", "/recall"),
    ("POST", "/responses"),
    ("POST", "/visualize/multi"),
    ("POST", "/datasets/{dataset_id}/sparql"),
    ("POST", "/datasets/{dataset_id}/lessons"),
    ("POST", "/llm/custom-prompt"),
    ("POST", "/llm/infer-schema"),
    ("POST", "/enola/call"),
    ("POST", "/enola/refresh/status"),
    ("POST", "/checks/connection"),
    ("POST", "/users/get-user-id"),
    # The person's own account, not the team's data.
    ("DELETE", "/search/history"),
    ("POST", "/auth/api-keys"),
    ("DELETE", "/auth/api-keys/{api_key_id}"),
    ("POST", "/auth/logout"),
    ("POST", "/configuration/store_user_configuration"),
    ("POST", "/agents/create"),
    ("POST", "/agents/register"),
    ("POST", "/agents/unregister"),
    ("DELETE", "/agents/{agent_id}"),
    # About accounts, which are no team's: for the server's administrators.
    ("POST", "/accounts/{user_id}/approve"),
    ("POST", "/accounts/{user_id}/reject"),
    ("POST", "/accounts/{user_id}/block"),
    ("PUT", "/accounts/{user_id}/administrator"),
    ("DELETE", "/accounts/{user_id}/administrator"),
    ("POST", "/system-accounts"),
    ("PATCH", "/system-accounts/{account_id}"),
    ("DELETE", "/system-accounts/{account_id}"),
    ("POST", "/system-accounts/{account_id}/keys"),
    ("DELETE", "/system-accounts/{account_id}/keys/{key_id}"),
    # The server's own settings, for its superuser.
    ("POST", "/settings"),
}


_ALWAYS_PATTERNS = [(method, route_pattern(path)) for method, path in _ALWAYS]
_READ_PATTERNS = [
    *((method, route_pattern(path)) for method, path in _READ_ROUTES),
    # A search as well, at the address its protocol sets.
    ("POST", re.compile("/omp/lookup/?")),
]


def _is_listed(request: Request, patterns: list[tuple[str, re.Pattern[str]]]) -> bool:
    path = request.scope["path"].removeprefix(request.scope.get("root_path", ""))
    return any(method == request.method and pattern.fullmatch(path) for method, pattern in patterns)


async def check_request_access(request: Request, user: User) -> None:
    """Refuse a request that ``user`` may not make in the team they work in.

    Raises:
        AccessLimitedError: The limit set for them does not allow it.
    """
    reads = request.method in ("GET", "HEAD", "OPTIONS")
    if reads and not via_mcp.get():
        return
    if _is_listed(request, _ALWAYS_PATTERNS):
        return
    level = await get_content_level(user, user.tenant_id)
    if level == "write":
        return
    if level == "read" and (reads or _is_listed(request, _READ_PATTERNS)):
        return
    raise AccessLimitedError(level)
