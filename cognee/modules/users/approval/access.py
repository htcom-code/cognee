"""What an account may do at all, before any question about teams and datasets."""

import re

from fastapi import Request
from sqlalchemy import select

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.connections.credential import current_credential
from cognee.modules.users.exceptions import PermissionDeniedError
from cognee.modules.users.models import User
from cognee.modules.users.system_accounts.kind import account_kind, is_system

from .config import account_approval_enabled

WAITING = "waiting"
REJECTED = "rejected"


class AccountNotApprovedError(PermissionDeniedError):
    """The account, or that of the person who created this agent, is waiting or was rejected."""

    def __init__(self, status: str, agent: bool = False, system: bool = False):
        if system:
            message = "A server administrator has blocked this system account."
        elif agent:
            message = "The account of the person who created this agent is not approved."
        elif status == WAITING:
            message = "Your account is waiting for the approval of a server administrator."
        else:
            message = (
                "A server administrator has refused your account. You can ask again in the web UI."
            )
        super().__init__(message=message, name="AccountNotApprovedError", log_level="INFO")


class NoTeamError(PermissionDeniedError):
    """The account works in no team, and this server has nothing outside of teams."""

    def __init__(self):
        super().__init__(
            message="You are not working in a team. Choose one of yours, or ask to join one in "
            "the web UI.",
            name="NoTeamError",
            log_level="INFO",
        )


def may_sign_in(user: User) -> bool:
    """Whether a login is accepted: also to see that the account waits or was rejected.

    Nobody signs in as a system account, in any way.
    """
    return (user.is_active or is_shut_out(user)) and not is_system(user)


def is_shut_out(user: User) -> bool:
    return user.account_status in (WAITING, REJECTED)


async def require_approved_account(user: User) -> None:
    """Refuse an account that is not approved, and the agents of one: that person has their keys.

    Raises:
        AccountNotApprovedError: The account or its creator's is waiting or was rejected.
    """
    if is_shut_out(user):
        raise AccountNotApprovedError(user.account_status, system=is_system(user))
    if user.parent_user_id is None:
        return
    async with get_relational_engine().get_async_session() as session:
        status = await session.scalar(
            select(User.account_status).where(User.id == user.parent_user_id)
        )
    if status is not None:
        raise AccountNotApprovedError(status, agent=True)


def works_without_team(user: User) -> bool:
    """Whether ``user`` is in no team, and has nothing outside of one: a system account never has."""
    return user.tenant_id is None and (account_approval_enabled() or is_system(user))


# What is left without a team: the way into one, and one's own password.
_WITHOUT_TEAM = {
    ("GET", "/auth/me"),
    ("PUT", "/auth/password"),
    ("GET", "/permissions/tenants/me"),
    ("POST", "/permissions/tenants/select"),
    ("POST", "/activity/calls"),
}
# A server administrator also decides about accounts and connections, sets up the server,
# reads its records, and creates the first team.
_ADMINISTRATOR_WITHOUT_TEAM = re.compile(
    "/api/v1/(((system-)?accounts|connections|notifications|mail|login-settings|records|backups)(/.*)?|permissions/tenants/?)"
)
_MCP_SOURCE = "/integrations/mcp/sources/{source_id}"
# What else the pages about the server ask for, signed in to the web UI. A key or an AI tool of
# an administrator has no use for it without a team.
_ADMINISTRATOR_ON_THE_WEB = {
    # The latest calls of a connection. Without a team these are their own only (``get_calls``).
    ("GET", "/activity/calls"),
    ("GET", "/contact"),
    ("PUT", "/contact"),
    # Data sources: which services are shown and who asked for one, and the MCP servers. The
    # accounts at them, and what these bring, are used in a team.
    ("GET", "/integrations/sources"),
    ("PUT", "/integrations/sources/services/{service}/hidden"),
    ("POST", "/integrations/sources/requests/{request_id}/reject"),
    ("DELETE", "/integrations/sources/wishes/{wish_id}"),
    ("GET", "/integrations/mcp/sources"),
    ("POST", "/integrations/mcp/sources/check"),
    ("GET", f"{_MCP_SOURCE}/tools"),
    ("POST", f"{_MCP_SOURCE}/call"),
    ("POST", f"{_MCP_SOURCE}/try"),
    ("PUT", _MCP_SOURCE),
    ("DELETE", _MCP_SOURCE),
    ("DELETE", f"{_MCP_SOURCE}/pending"),
    ("PUT", f"{_MCP_SOURCE}/on"),
    ("GET", "/integrations/mcp/images/{image_id}"),
}


def _is_one_of(routes: set[tuple[str, str]], method: str, path: str) -> bool:
    from cognee.modules.call_log.actions import route_pattern

    return any(
        method == route_method and route_pattern(route).fullmatch(path)
        for route_method, route in routes
    )


def _is_on_the_web() -> bool:
    from cognee.modules.users.team_access import via_mcp

    return current_credential.get() is None and not via_mcp.get()


async def require_team(request: Request, user: User) -> None:
    """Refuse a request of somebody in no team, unless it is about getting into one.

    Raises:
        NoTeamError: There is no team to do this in.
    """
    from .administrators import is_administrator

    if not works_without_team(user):
        return
    path = request.scope["path"].removeprefix(request.scope.get("root_path", ""))
    if account_kind(user) == "person":
        if _is_one_of(_WITHOUT_TEAM, request.method, path):
            return
        if is_administrator(user) and (
            _ADMINISTRATOR_WITHOUT_TEAM.fullmatch(path)
            or (_is_on_the_web() and _is_one_of(_ADMINISTRATOR_ON_THE_WEB, request.method, path))
        ):
            return
    raise NoTeamError()
