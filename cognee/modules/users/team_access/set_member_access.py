from collections.abc import Awaitable, Callable
from uuid import UUID

from fastapi import status
from sqlalchemy import delete, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from cognee.exceptions import CogneeValidationError
from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.approval.config import account_approval_enabled
from cognee.modules.users.approval.history import record_event
from cognee.modules.users.exceptions import PermissionDeniedError
from cognee.modules.users.methods import get_user
from cognee.modules.users.models import (
    PrincipalCapability,
    Role,
    Tenant,
    User,
    UserRole,
    UserTenant,
)
from cognee.modules.users.permissions.permission_types import CAPABILITY_TYPES, MANAGE_USERS
from cognee.modules.users.system_accounts.kind import is_system

from .levels import is_team_manager


def _refuse(message: str) -> CogneeValidationError:
    return CogneeValidationError(
        message=message, name="CogneeValidationError", status_code=status.HTTP_400_BAD_REQUEST
    )


async def _manages_without_own_grant(user_id: UUID, tenant_id: UUID) -> bool:
    """Whether a role of the person, or the team itself, lets them manage users."""
    role_ids = (
        select(UserRole.role_id)
        .join(Role, Role.id == UserRole.role_id)
        .where(UserRole.user_id == user_id, Role.tenant_id == tenant_id)
    )
    async with get_relational_engine().get_async_session() as session:
        grant = await session.execute(
            select(PrincipalCapability.principal_id).where(
                PrincipalCapability.tenant_id == tenant_id,
                PrincipalCapability.capability == MANAGE_USERS,
                or_(
                    PrincipalCapability.principal_id == tenant_id,
                    PrincipalCapability.principal_id.in_(role_ids),
                ),
            )
        )
        return grant.first() is not None


async def _record(
    session: AsyncSession,
    user_id: UUID,
    tenant_id: UUID,
    requester_id: UUID,
    limits: dict[str, str | None],
) -> None:
    people = {
        "user": await session.get(User, user_id),
        "actor": await session.get(User, requester_id),
        "team": await session.get(Tenant, tenant_id),
    }
    if "access" in limits:
        record_event(session, "member_access_changed", access=limits["access"], **people)
    if "mcp_scope" in limits:
        scope = limits["mcp_scope"] or "default"
        record_event(session, "member_mcp_scope_changed", access=scope, **people)


async def prepare_member_access(
    tenant_id: UUID, user_id: UUID, requester_id: UUID, limits: dict[str, str | None]
) -> Callable[[AsyncSession], Awaitable[None]]:
    """Check a change of what a member of the team may do at most.

    Returns what makes the change in a transaction of the caller's.

    ``limits`` holds the ones to change: ``access`` ("read", "write" or "admin") and
    ``mcp_scope`` ("off", "read", "write", "admin", or None for the team's default).

    "admin" as ``access`` is holding the manage_users capability: it is granted here.
    "read" or "write" takes it away again, with any other capability the person was given,
    since those are managing too. Only the owner of the team does either.

    Raises:
        PermissionDeniedError: If the requester cannot manage users in the team, or is not
            its owner and the change is about the owner or an admin, or makes one.
        EntityNotFoundError: If the person is not in the team. Raised by the change itself.
        CogneeValidationError: If ``access`` is set for the owner, who always manages; if an
            admin is one through a role, which this cannot take away; if the "admin" scope
            is set for somebody who may not manage; or anything is set for an agent, which
            has its creator's limits and never manages.
    """
    from cognee.modules.users.capabilities.methods.grant_capability import insert_grants
    from cognee.modules.users.permissions.methods import (
        get_tenant,
        has_user_management_permission,
    )

    await has_user_management_permission(requester_id, tenant_id)
    owner_id = (await get_tenant(tenant_id)).owner_id
    access = limits.get("access")
    was_manager = await is_team_manager(user_id, tenant_id)
    if (was_manager or access == "admin") and requester_id != owner_id:
        raise PermissionDeniedError(
            message="Only the owner of the team can change the owner and admins, or make one."
        )
    if user_id == owner_id and "access" in limits:
        raise _refuse("The owner of a team always manages it.")
    user = await get_user(user_id)
    if user.parent_user_id is not None:
        raise _refuse("An agent has the access of the person who created it.")
    if is_system(user) and "admin" in (access, limits.get("mcp_scope")):
        raise _refuse("A system account never manages a team.")
    manages = access == "admin" if "access" in limits else was_manager
    if was_manager and not manages and await _manages_without_own_grant(user_id, tenant_id):
        raise _refuse(
            "This person manages the team through a role. Take them out of the role first."
        )
    if limits.get("mcp_scope") == "admin" and not manages:
        raise _refuse("The admin scope is for the owner and admins of the team.")

    values: dict[str, str | bool | None] = {}
    if "access" in limits:
        # The capability says who is an admin; the column keeps the level below it.
        values["access"] = "write" if access == "admin" else access
    if "mcp_scope" in limits:
        scope = limits["mcp_scope"]
        values["mcp_scope"] = "write" if scope == "admin" else scope
        values["mcp_admin"] = True if scope == "admin" else None
    elif was_manager != manages:
        # Their AI tools stop managing with them, and do not start again by themselves.
        values["mcp_admin"] = None

    async def change(session: AsyncSession) -> None:
        result = await session.execute(
            update(UserTenant)
            .where(UserTenant.user_id == user_id, UserTenant.tenant_id == tenant_id)
            .values(**values)
        )
        if result.rowcount == 0:
            raise EntityNotFoundError(message="User not found in this tenant.")
        # Only the owner gets here with a change of who manages, and the owner may grant and
        # revoke every capability.
        if manages and not was_manager:
            await insert_grants(session, user_id, tenant_id, [MANAGE_USERS], requester_id)
        elif was_manager and not manages:
            await session.execute(
                delete(PrincipalCapability).where(
                    PrincipalCapability.principal_id == user_id,
                    PrincipalCapability.tenant_id == tenant_id,
                    PrincipalCapability.capability.in_(sorted(CAPABILITY_TYPES)),
                )
            )
        if is_system(user) or account_approval_enabled():
            await _record(session, user_id, tenant_id, requester_id, limits)

    return change


async def set_member_access(
    tenant_id: UUID, user_id: UUID, requester_id: UUID, limits: dict[str, str | None]
) -> None:
    """Change what a member of the team may do at most, as ``prepare_member_access`` says."""
    change = await prepare_member_access(tenant_id, user_id, requester_id, limits)
    async with get_relational_engine().get_async_session() as session:
        await change(session)
        await session.commit()
