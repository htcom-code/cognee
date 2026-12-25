from uuid import UUID

from fastapi import status
from sqlalchemy import update

from cognee.exceptions import CogneeValidationError
from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.exceptions import PermissionDeniedError
from cognee.modules.users.methods import get_user
from cognee.modules.users.models import UserTenant

from .levels import is_team_manager


async def set_member_access(
    tenant_id: UUID, user_id: UUID, requester_id: UUID, limits: dict[str, str | None]
) -> None:
    """Change what a member of the team may do at most.

    ``limits`` holds the ones to change: ``access`` ("read" or "write") and ``mcp_scope``
    ("off", "read", "write", or None for the team's default).

    Raises:
        PermissionDeniedError: If the requester cannot manage users in the team, or is an
            admin and the member is the owner or an admin. Only the owner limits those.
        EntityNotFoundError: If the person is not in the team.
        CogneeValidationError: If ``access`` is set for the owner or an admin, who always
            read and write, or anything is set for an agent, which has its creator's limits.
    """
    from cognee.modules.users.permissions.methods import (
        get_tenant,
        has_user_management_permission,
    )

    await has_user_management_permission(requester_id, tenant_id)
    owner_id = (await get_tenant(tenant_id)).owner_id
    is_manager = await is_team_manager(user_id, tenant_id)
    if is_manager and requester_id != owner_id:
        raise PermissionDeniedError(
            message="Only the owner of the team can limit the owner and admins."
        )
    if is_manager and "access" in limits:
        raise CogneeValidationError(
            message="The owner and admins of a team always read and write.",
            name="CogneeValidationError",
            status_code=status.HTTP_400_BAD_REQUEST,
        )
    if (await get_user(user_id)).parent_user_id is not None:
        raise CogneeValidationError(
            message="An agent has the access of the person who created it.",
            name="CogneeValidationError",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    async with get_relational_engine().get_async_session() as session:
        result = await session.execute(
            update(UserTenant)
            .where(UserTenant.user_id == user_id, UserTenant.tenant_id == tenant_id)
            .values(**limits)
        )
        if result.rowcount == 0:
            raise EntityNotFoundError(message="User not found in this tenant.")
        await session.commit()
