from contextvars import ContextVar
from typing import Literal
from uuid import UUID

from sqlalchemy import select

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.connections.credential import ConnectionLimitError, current_credential
from cognee.modules.users.exceptions import CapabilityDeniedError, PermissionDeniedError
from cognee.modules.users.models import User, UserTenant
from cognee.modules.users.permissions.permission_types import MANAGE_USERS
from cognee.modules.users.system_accounts.kind import is_system

from .mcp_settings import get_team_mcp_settings

# Each level includes the ones before it. "admin" is managing the team: its members, what
# they may do, what is shared with all of them, and its settings.
AccessLevel = Literal["off", "read", "write", "admin"]
_ORDER: tuple[AccessLevel, ...] = ("off", "read", "write", "admin")

# The current request comes from the MCP server, which marks each one. Set by
# get_authenticated_user, and inherited by the background work the request starts.
via_mcp: ContextVar[bool] = ContextVar("cognee_via_mcp", default=False)


class AccessLimitedError(PermissionDeniedError):
    """The person's limit in the team, or that of their AI tools, does not allow this."""

    def __init__(self, level: AccessLevel):
        credential = current_credential.get()
        if credential is not None and credential.access == "read" and level == "read":
            limit = "This connection may only read. Its person can make another one in the web UI."
            super().__init__(message=limit)
            return
        if via_mcp.get():
            limit = (
                "MCP is switched off for you in this team."
                if level == "off"
                else "You may only read in this team through MCP."
            )
        else:
            limit = "Your access to this team is read only."
        super().__init__(message=f"{limit} The team's owner and admins can change that.")


class McpAdminScopeError(CapabilityDeniedError):
    """The person may manage the team, but the AI tools they connect through MCP may not.

    A CapabilityDeniedError, so that what asks "does the requester hold this?" gets a no.
    """

    def __init__(self, log_level: str = "ERROR"):
        PermissionDeniedError.__init__(
            self,
            message="Managing a team through MCP needs the admin scope. "
            "The team's owner can give it to you.",
            log_level=log_level,
        )


async def is_team_manager(user_id: UUID, tenant_id: UUID) -> bool:
    """Whether the person is the owner of the team or one of its admins."""
    from cognee.modules.users.permissions.methods import get_effective_capabilities

    return MANAGE_USERS in await get_effective_capabilities(user_id, tenant_id)


async def _get_limits(
    user: User, tenant_id: UUID
) -> tuple[UUID, str | None, str | None, bool | None]:
    """The person ``user`` acts for, and the limits stored for them.

    An agent has the limits of the person who created it: that person holds its keys.
    """
    async with get_relational_engine().get_async_session() as session:
        person_id, parent_id = user.id, user.parent_user_id
        while parent_id is not None:
            person_id = parent_id
            parent_id = await session.scalar(
                select(User.parent_user_id).where(User.id == person_id)
            )
        limits = (
            await session.execute(
                select(UserTenant.access, UserTenant.mcp_scope, UserTenant.mcp_admin).where(
                    UserTenant.user_id == person_id, UserTenant.tenant_id == tenant_id
                )
            )
        ).first()
    return (person_id, *(limits or (None, None, None)))


def stored_mcp_scope(mcp_scope: str | None, mcp_admin: bool | None) -> AccessLevel | None:
    """The scope set for a member, or None for the default of the team.

    "admin" is kept as "write" with ``mcp_admin`` beside it, so an image from before the
    admin scope reads a value it knows.
    """
    return "admin" if mcp_scope == "write" and mcp_admin else mcp_scope  # type: ignore[return-value]


async def _get_mcp_scope(
    tenant_id: UUID, mcp_scope: str | None, mcp_admin: bool | None
) -> AccessLevel:
    settings = await get_team_mcp_settings(tenant_id)
    if not settings.enabled:
        return "off"
    return stored_mcp_scope(mcp_scope, mcp_admin) or settings.default_scope


async def _get_level(user: User, tenant_id: UUID | None, mcp: bool) -> AccessLevel:
    if tenant_id is None:
        return "write"
    person_id, access, mcp_scope, mcp_admin = await _get_limits(user, tenant_id)
    # A limit set before somebody became an admin does not count while they are one.
    level: AccessLevel = "write"
    # Whatever a role or the team grants, a system account does not manage.
    if not is_system(user) and await is_team_manager(person_id, tenant_id):
        # An agent works with content. It never manages, whoever created it.
        level = "admin" if user.parent_user_id is None else "write"
    elif access == "read":
        level = "read"
    if not mcp:
        return level
    return min(level, await _get_mcp_scope(tenant_id, mcp_scope, mcp_admin), key=_ORDER.index)


async def is_limited_to_reading(user: User, tenant_id: UUID | None) -> bool:
    """Whether the team lets the person only read, whatever the current request may do."""
    if tenant_id is None:
        return False
    person_id, access, _, _ = await _get_limits(user, tenant_id)
    return await _only_reads(user, person_id, tenant_id, access)


async def require_more_than_reading(user: User, *tenant_ids: UUID | None) -> None:
    """For a route that is open to who may only read, and the part of it that is not.

    Raises:
        AccessLimitedError: One of these teams lets the person only read.
    """
    for tenant_id in tenant_ids:
        if await is_limited_to_reading(user, tenant_id):
            raise AccessLimitedError("read")


async def _only_reads(user: User, person_id: UUID, tenant_id: UUID, access: str | None) -> bool:
    # A limit set before somebody became an admin does not count while they are one.
    return access == "read" and (is_system(user) or not await is_team_manager(person_id, tenant_id))


async def get_content_level(user: User, tenant_id: UUID | None) -> AccessLevel:
    """What the current request may do for ``user`` with the team's content: up to "write".

    Asked on every request, so whether they manage the team is looked up only for somebody
    who has a limit that it would lift.
    """
    if tenant_id is None:
        return "write"
    person_id, access, mcp_scope, mcp_admin = await _get_limits(user, tenant_id)
    level: AccessLevel = "write"
    if await _only_reads(user, person_id, tenant_id, access):
        level = "read"
    credential = current_credential.get()
    if credential is not None and credential.access == "read":
        level = "read"
    if not via_mcp.get():
        return level
    return min(level, await _get_mcp_scope(tenant_id, mcp_scope, mcp_admin), key=_ORDER.index)


async def get_own_level(user: User, tenant_id: UUID | None) -> AccessLevel:
    """What ``user`` may do in the team at most without MCP."""
    return await _get_level(user, tenant_id, False)


async def get_mcp_level(user: User, tenant_id: UUID | None) -> AccessLevel:
    """What an AI tool connected through MCP may do for ``user`` in the team at most.

    Asked by a connection, it is what that connection may do.
    """
    level = await _get_level(user, tenant_id, True)
    credential = current_credential.get()
    if credential is not None and credential.access == "read":
        return min(level, "read", key=_ORDER.index)
    return level


async def require_write_access(user: User, tenant_id: UUID | None) -> None:
    from cognee.modules.users.approval.access import NoTeamError, works_without_team

    if works_without_team(user):
        raise NoTeamError()
    level = await get_content_level(user, tenant_id)
    if level != "write":
        raise AccessLimitedError(level)


async def may_write_in_team(user: User) -> bool:
    """Whether this request may write for ``user``, in the team they work in."""
    try:
        await require_write_access(user, user.tenant_id)
    except PermissionDeniedError:
        return False
    return True


async def require_managing_request(
    requester_id: UUID, tenant_id: UUID, log_level: str = "ERROR"
) -> None:
    """Refuse a managing action that the requester's kind of request may not make.

    Called for a requester who holds the capability the action needs, by the one check all
    managing goes through (``has_grant_permission``).

    Raises:
        CapabilityDeniedError: The requester is an agent or a system account.
        McpAdminScopeError: The request comes through MCP without the admin scope.
        ConnectionLimitError: The connection may only read, or is for another team.
    """
    credential = current_credential.get()
    if credential is not None and (
        credential.access == "read" or credential.tenant_id not in (None, tenant_id)
    ):
        raise ConnectionLimitError("This connection cannot manage this team.")
    async with get_relational_engine().get_async_session() as session:
        requester = (
            await session.execute(
                select(User.parent_user_id, User.kind).where(User.id == requester_id)
            )
        ).first()
        limits = (
            await session.execute(
                select(UserTenant.mcp_scope, UserTenant.mcp_admin).where(
                    UserTenant.user_id == requester_id, UserTenant.tenant_id == tenant_id
                )
            )
        ).first()
    if requester is not None and any(requester):
        raise CapabilityDeniedError(MANAGE_USERS, log_level=log_level)
    if via_mcp.get() and await _get_mcp_scope(tenant_id, *(limits or (None, None))) != "admin":
        raise McpAdminScopeError(log_level=log_level)
