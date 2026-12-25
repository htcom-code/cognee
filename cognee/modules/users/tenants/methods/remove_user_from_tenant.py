from uuid import UUID

from fastapi import status
from sqlalchemy import select

from cognee.exceptions import CogneeValidationError
from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.approval.config import account_approval_enabled
from cognee.modules.users.approval.team_requests import note_member_removed
from cognee.modules.users.methods import get_user
from cognee.modules.users.models.UserTenant import UserTenant
from cognee.modules.users.permissions.methods import (
    get_tenant,
    has_grant_permission,
    has_user_management_permission,
)
from cognee.modules.users.permissions.permission_types import REVOKE_CAPABILITIES
from cognee.modules.users.system_accounts.kind import is_system
from cognee.modules.users.team_access.levels import is_team_manager
from cognee.modules.users.tenants.methods.revoke_tenant_access import revoke_tenant_access


async def remove_user_from_tenant(user_id: UUID, tenant_id: UUID, owner_id: UUID) -> None:
    """
    Remove a user from a tenant.

    The tenant owner or any user with user management permission in the tenant
    (an admin) can remove users. Removing an admin takes the right to revoke
    capabilities as well, which only the owner has by default, since it
    unmakes one. The tenant owner cannot be removed from their own tenant.
    Removes the user from all roles in the tenant, revokes their permissions on datasets belonging to the tenant, and
    revokes the capabilities granted to them personally in the tenant. The API
    keys and dataset permissions of the agents they created, and of those
    agents' agents, are revoked too.
    Data owned by the removed user within the tenant (e.g. datasets they
    created) remains in the tenant; only their membership and direct
    permissions are removed.

    Args:
        user_id: Id of the user to remove.
        tenant_id: Id of the tenant.
        owner_id: Id of the requester (must be tenant owner or have user
            management permission in the tenant).

    Raises:
        PermissionDeniedError: If requester is not the tenant owner and does
            not have user management permission in the tenant, or the user is
            an admin and the requester may not revoke capabilities.
        TenantNotFoundError: If the tenant does not exist.
        EntityNotFoundError: If the user does not exist or is not in the tenant.
        CogneeValidationError: If attempting to remove the tenant owner.
    """
    await has_user_management_permission(requester_id=owner_id, tenant_id=tenant_id)
    tenant = await get_tenant(tenant_id)

    if tenant.owner_id == user_id:
        raise CogneeValidationError(
            message="Cannot remove the tenant owner from their own tenant.",
            name="CogneeValidationError",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    user = await get_user(user_id)
    if await is_team_manager(user_id, tenant_id):
        await has_grant_permission(owner_id, tenant_id, REVOKE_CAPABILITIES)

    db_engine = get_relational_engine()
    async with db_engine.get_async_session() as session:
        # Check user is in tenant
        user_tenant_result = await session.execute(
            select(UserTenant).where(
                UserTenant.user_id == user_id,
                UserTenant.tenant_id == tenant_id,
            )
        )
        if user_tenant_result.scalars().first() is None:
            raise EntityNotFoundError(message="User not found in this tenant.")

        await revoke_tenant_access(session, user_id, tenant_id)
        if account_approval_enabled() or is_system(user):
            await note_member_removed(session, user_id, tenant_id, owner_id)

        await session.commit()
