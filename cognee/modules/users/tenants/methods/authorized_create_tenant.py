from uuid import UUID

from sqlalchemy import select

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.exceptions import PermissionDeniedError
from cognee.modules.users.models import User, UserTenant
from cognee.modules.users.permissions.methods import may_manage_users
from cognee.modules.users.team_access import via_mcp

from .create_tenant import create_tenant


async def authorized_create_tenant(tenant_name: str, user: User) -> UUID:
    """
        Create a tenant for a requester who may: the server's superuser, or somebody who
        manages a tenant already (its owner or an admin). The requester owns the new one.

        Managing counts the way it does everywhere (has_user_management_permission), so an
        agent, or an AI tool connected through MCP without the admin scope, creates none.
    Args:
        tenant_name: Name of the new tenant.
        user: The requester.

    Returns:
        UUID: Id of the new tenant.

    Raises:
        PermissionDeniedError: If the requester is neither.
        EntityAlreadyExistsError: If a tenant of that name exists.
    """
    # Through MCP a superuser needs the admin scope in a team they manage, like anybody else.
    if not user.is_superuser or user.parent_user_id is not None or via_mcp.get():
        async with get_relational_engine().get_async_session() as session:
            tenant_ids = (
                await session.scalars(
                    select(UserTenant.tenant_id).where(UserTenant.user_id == user.id)
                )
            ).all()
        for tenant_id in tenant_ids:
            if await may_manage_users(user.id, tenant_id):
                break
        else:
            raise PermissionDeniedError(
                message="Only the server's administrator and the admins of a team "
                "can create a team."
            )
    return await create_tenant(tenant_name=tenant_name, user_id=user.id)
