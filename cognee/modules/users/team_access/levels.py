from contextvars import ContextVar
from typing import Literal
from uuid import UUID

from sqlalchemy import select

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.exceptions import CapabilityDeniedError, PermissionDeniedError
from cognee.modules.users.models import User, UserTenant

from .mcp_settings import get_team_mcp_settings

AccessLevel = Literal["off", "read", "write"]
_ORDER: tuple[AccessLevel, ...] = ("off", "read", "write")

# The current request comes from the MCP server, which marks each one. Set by
# get_authenticated_user, and inherited by the background work the request starts.
via_mcp: ContextVar[bool] = ContextVar("cognee_via_mcp", default=False)


class AccessLimitedError(PermissionDeniedError):
    """The person's limit in the team, or that of their AI tools, does not allow this."""

    def __init__(self, level: AccessLevel):
        if via_mcp.get():
            limit = (
                "MCP is switched off for you in this team."
                if level == "off"
                else "You may only read in this team through MCP."
            )
        else:
            limit = "Your access to this team is read only."
        super().__init__(message=f"{limit} The team's owner and admins can change that.")


async def is_team_manager(user_id: UUID, tenant_id: UUID) -> bool:
    """Whether the person is the owner of the team or one of its admins."""
    from cognee.modules.users.permissions.methods import has_user_management_permission

    try:
        return await has_user_management_permission(user_id, tenant_id, log_level="DEBUG")
    except CapabilityDeniedError:
        return False


async def _get_limits(user: User, tenant_id: UUID) -> tuple[UUID, str | None, str | None]:
    """The person ``user`` acts for, and the two limits stored for them.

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
                select(UserTenant.access, UserTenant.mcp_scope).where(
                    UserTenant.user_id == person_id, UserTenant.tenant_id == tenant_id
                )
            )
        ).first()
    return (person_id, *(limits or (None, None)))


async def _get_level(user: User, tenant_id: UUID | None, mcp: bool) -> AccessLevel:
    if tenant_id is None:
        return "write"
    person_id, access, mcp_scope = await _get_limits(user, tenant_id)
    # A limit set before somebody became an admin does not count while they are one.
    level: AccessLevel = "write"
    if access == "read" and not await is_team_manager(person_id, tenant_id):
        level = "read"
    if not mcp:
        return level
    settings = await get_team_mcp_settings(tenant_id)
    scope = (mcp_scope or settings.default_scope) if settings.enabled else "off"
    return min(level, scope, key=_ORDER.index)


async def get_access_level(user: User, tenant_id: UUID | None) -> AccessLevel:
    """What the current request may do for ``user`` in the team at most.

    Outside a team there is nobody to set a limit.
    """
    return await _get_level(user, tenant_id, via_mcp.get())


async def get_own_level(user: User, tenant_id: UUID | None) -> AccessLevel:
    """What ``user`` may do in the team at most without MCP."""
    return await _get_level(user, tenant_id, False)


async def get_mcp_level(user: User, tenant_id: UUID | None) -> AccessLevel:
    """What an AI tool connected through MCP may do for ``user`` in the team at most."""
    return await _get_level(user, tenant_id, True)


async def require_write_access(user: User, tenant_id: UUID | None) -> None:
    level = await get_access_level(user, tenant_id)
    if level != "write":
        raise AccessLimitedError(level)
