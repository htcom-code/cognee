"""One check per request against the person's limit, before the route runs.

It fails closed: a request that is not a GET counts as a write unless it is listed here, so a
new route is refused to someone who may only read until somebody decides otherwise.

Managing a team, the level above writing, is not decided here but where every managing action
asks for its capability (``has_grant_permission``): there the team is the one the action is
about, which need not be the one the person works in.
"""

import re
from uuid import UUID

from fastapi import Request

from cognee.modules.call_log.actions import route_pattern
from cognee.modules.users.connections.credential import current_credential
from cognee.modules.users.models import User
from cognee.modules.users.permissions.methods.get_managed_tenant_ids import get_managed_tenant_ids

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
    ("POST", "/conversations/ask"),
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
    # Of an MCP server that is a data source. One that writes asks for writing itself.
    ("POST", "/integrations/mcp/tools/read"),
    ("POST", "/integrations/mcp/tools/write"),
    ("POST", "/conversations/writes/{write_id}/decide"),
    # The person's own account, not the team's data.
    ("DELETE", "/search/history"),
    ("DELETE", "/conversations/{conversation_id}"),
    ("POST", "/auth/api-keys"),
    ("DELETE", "/auth/api-keys/{api_key_id}"),
    ("POST", "/auth/logout"),
    ("POST", "/configuration/store_user_configuration"),
    ("POST", "/agents/create"),
    ("POST", "/agents/register"),
    ("POST", "/agents/unregister"),
    ("DELETE", "/agents/{agent_id}"),
    # Asking for more than reading is for those who may only read.
    ("POST", "/permissions/tenants/{tenant_id}/my-access/requests"),
    ("DELETE", "/permissions/tenants/{tenant_id}/my-access/requests/{request_id}"),
    ("POST", "/permissions/tenants/{tenant_id}/my-access/requests/{request_id}/close"),
    # What the server is asked to use, which is the same in every team.
    ("POST", "/integrations/sources/services/{service}/requests"),
    ("DELETE", "/integrations/sources/requests/{request_id}"),
    ("POST", "/integrations/sources/wishes"),
    ("DELETE", "/integrations/sources/wishes/{wish_id}"),
    # A person's connections, in every team they are in.
    ("POST", "/connections/keys"),
    ("PATCH", "/connections/{connection_id}"),
    ("DELETE", "/connections/{connection_id}"),
    ("DELETE", "/connections/everybody/{connection_id}"),
    ("POST", "/connections/requests/{request_id}/key"),
    ("DELETE", "/connections/requests/{request_id}"),
    ("POST", "/connections/requests/{request_id}/approve"),
    ("POST", "/connections/requests/{request_id}/reject"),
    ("PUT", "/connections/methods/{method}"),
    ("POST", "/connections/consent"),
    ("POST", "/connections/consent/allow"),
    ("POST", "/connections/consent/refuse"),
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
    ("PUT", "/auth/password"),
    # The server's own settings, for those who run it. Each of these asks for that itself.
    ("POST", "/settings"),
    ("PUT", "/mail"),
    ("POST", "/mail/test"),
    ("PUT", "/contact"),
    ("PUT", "/conversations/usage/price"),
    ("PUT", "/login-settings/sign-up"),
    ("PUT", "/login-settings/allowed"),
    ("PUT", "/login-settings/providers/{provider}"),
    ("DELETE", "/login-settings/providers/{provider}"),
    ("POST", "/login-settings/providers/{provider}/check"),
    ("PUT", "/integrations/sources/services/{service}/app"),
    ("DELETE", "/integrations/sources/services/{service}/app"),
    ("PUT", "/integrations/sources/services/{service}/hidden"),
    ("POST", "/integrations/sources/requests/{request_id}/reject"),
    ("POST", "/integrations/mcp/sources/check"),
    ("POST", "/integrations/mcp/sources/{source_id}/call"),
    ("POST", "/integrations/mcp/sources/{source_id}/try"),
    ("PUT", "/integrations/mcp/sources/{source_id}"),
    ("PUT", "/integrations/mcp/sources/{source_id}/on"),
    ("DELETE", "/integrations/mcp/sources/{source_id}/pending"),
    ("DELETE", "/integrations/mcp/sources/{source_id}"),
    ("PUT", "/records/keeping"),
    ("POST", "/records/keeping/check"),
    ("POST", "/backups"),
    ("PUT", "/backups/settings"),
    # The server's as well, or those of a team, for who manages that one.
    ("PUT", "/notifications/events/{event}"),
    ("POST", "/notifications/tools"),
    ("POST", "/notifications/test"),
    ("POST", "/notifications/read"),
    ("PUT", "/notifications/ways"),
    ("DELETE", "/notifications/ways/{way_id}"),
    ("POST", "/notifications/failures/{failure_id}/retry"),
}

# Only for a person signed in to the web UI. They end an account of their own at a service, and
# the routes refuse them what is more than that.
_SIGNED_IN_ROUTES = {
    ("DELETE", "/integrations/{provider}/connection"),
    ("DELETE", "/integrations/mcp/cards/{source_id}/account"),
}


_ALWAYS_PATTERNS = [(method, route_pattern(path)) for method, path in _ALWAYS]
_READ_PATTERNS = [
    *((method, route_pattern(path)) for method, path in _READ_ROUTES),
    # A search as well, at the address its protocol sets.
    ("POST", re.compile("/omp/lookup/?")),
]
_SIGNED_IN_PATTERNS = [(method, route_pattern(path)) for method, path in _SIGNED_IN_ROUTES]


def _path(request: Request) -> str:
    return request.scope["path"].removeprefix(request.scope.get("root_path", ""))


def _is_listed(request: Request, patterns: list[tuple[str, re.Pattern[str]]]) -> bool:
    path = _path(request)
    return any(method == request.method and pattern.fullmatch(path) for method, pattern in patterns)


# Managing a team, or ending what is shared with all of it, names the team in the path.
_NAMED_TEAM = re.compile(
    r"/api/v1/permissions/(?:tenants|(datasets))/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:/.*)?",
    re.IGNORECASE,
)


async def _manages_another_team(request: Request, user: User) -> bool:
    """Whether somebody signed in manages a team that is not the one they work in.

    Their limit where they work says nothing about it. An AI tool (MCP) and an API key stay
    with the team that is worked in.
    """
    if via_mcp.get() or "X-Api-Key" in request.headers:
        return False
    path = _path(request)
    if request.method == "POST" and path.rstrip("/") == "/api/v1/permissions/tenants":
        return user.is_superuser or bool(await get_managed_tenant_ids(user.id))
    named = _NAMED_TEAM.fullmatch(path)
    if named is None or (named[1] and request.method != "DELETE"):
        return False
    return UUID(named[2]) in await get_managed_tenant_ids(user.id)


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
    if level == "read":
        if reads or _is_listed(request, _READ_PATTERNS):
            return
        signed_in = current_credential.get() is None and not via_mcp.get()
        if signed_in and _is_listed(request, _SIGNED_IN_PATTERNS):
            return
    if await _manages_another_team(request, user):
        return
    raise AccessLimitedError(level)
