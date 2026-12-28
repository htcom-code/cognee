from uuid import UUID

from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from cognee.exceptions import CogneeValidationError
from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.data.models.Dataset import Dataset
from cognee.modules.users.approval.config import account_approval_enabled
from cognee.modules.users.approval.team_requests import note_member_removed
from cognee.modules.users.methods import get_user
from cognee.modules.users.methods.get_agent_user_ids import get_agent_user_ids
from cognee.modules.users.models import User
from cognee.modules.users.models.UserTenant import UserTenant
from cognee.modules.users.permissions.methods import (
    get_tenant,
    has_grant_permission,
    has_user_management_permission,
)
from cognee.modules.users.permissions.methods.set_grants import set_grants
from cognee.modules.users.permissions.permission_types import (
    PERMISSION_TYPES,
    REVOKE_CAPABILITIES,
)
from cognee.modules.users.system_accounts.kind import is_system
from cognee.modules.users.team_access.levels import is_team_manager
from cognee.modules.users.tenants.methods.revoke_tenant_access import revoke_tenant_access


class SuccessorNeededError(CogneeValidationError):
    """The user has datasets in the tenant, and nobody was named who takes care of them."""

    error_code = "successor_needed"

    def __init__(self):
        super().__init__(
            "The user has datasets in this tenant. Name a member who takes care of them.",
            "SuccessorNeededError",
            status.HTTP_409_CONFLICT,
            log=False,
        )


async def _find_datasets(session: AsyncSession, user_id: UUID, tenant_id: UUID) -> list[Dataset]:
    """The datasets of the user and of the agents they created."""
    owners = [user_id, *await get_agent_user_ids(session, user_id)]
    return list(
        await session.scalars(
            select(Dataset)
            .where(Dataset.owner_id.in_(owners), Dataset.tenant_id == tenant_id)
            .order_by(Dataset.name, Dataset.id)
        )
    )


async def get_datasets_to_hand_over(
    user_id: UUID, tenant_id: UUID, requester_id: UUID
) -> list[Dataset]:
    """The datasets that need somebody else to take care of them before the user is removed."""
    await has_user_management_permission(requester_id=requester_id, tenant_id=tenant_id)
    async with get_relational_engine().get_async_session() as session:
        return await _find_datasets(session, user_id, tenant_id)


async def _hand_over(
    session: AsyncSession, user_id: UUID, tenant_id: UUID, successor_id: UUID | None
) -> None:
    """Give the successor every permission on the datasets of the user.

    ``Dataset.owner_id`` stays: it names where the databases of the dataset are stored.
    """
    datasets = await _find_datasets(session, user_id, tenant_id)
    if not datasets:
        return
    if successor_id is None or successor_id == user_id:
        raise SuccessorNeededError()
    successor = await session.get(User, successor_id)
    membership = await session.get(UserTenant, (successor_id, tenant_id))
    if membership is None or is_system(successor):
        raise EntityNotFoundError(message="Successor not found in this tenant.")
    for dataset in datasets:
        await set_grants(session, dataset.id, {successor_id: frozenset(PERMISSION_TYPES)})


async def remove_user_from_tenant(
    user_id: UUID, tenant_id: UUID, owner_id: UUID, successor_id: UUID | None = None
) -> None:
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
    permissions are removed. If there are such datasets, the successor, a member
    of the tenant, gets every permission on them.

    Args:
        user_id: Id of the user to remove.
        tenant_id: Id of the tenant.
        owner_id: Id of the requester (must be tenant owner or have user
            management permission in the tenant).
        successor_id: Who takes care of the user's datasets in the tenant.

    Raises:
        PermissionDeniedError: If requester is not the tenant owner and does
            not have user management permission in the tenant, or the user is
            an admin and the requester may not revoke capabilities.
        TenantNotFoundError: If the tenant does not exist.
        EntityNotFoundError: If the user does not exist or is not in the tenant.
        CogneeValidationError: If attempting to remove the tenant owner.
        SuccessorNeededError: If the user has datasets in the tenant and there is no successor.
    """
    await has_user_management_permission(requester_id=owner_id, tenant_id=tenant_id)
    tenant = await get_tenant(tenant_id)

    if tenant.owner_id == user_id:
        raise CogneeValidationError(
            message="Cannot remove the tenant owner from their own tenant.",
            name="CogneeValidationError",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    await get_user(user_id)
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

        await _hand_over(session, user_id, tenant_id, successor_id)
        ended = await revoke_tenant_access(session, user_id, tenant_id)
        await note_member_removed(session, user_id, tenant_id, owner_id, ended)

        await session.commit()
