from uuid import UUID

from cognee.modules.users.exceptions import PermissionDeniedError
from cognee.modules.users.models import User
from cognee.modules.users.permissions.methods import get_managed_tenant_ids
from cognee.modules.users.team_access import via_mcp

from .create_tenant import create_tenant


async def may_create_tenant(user: User) -> bool:
    """Whether the current request may create a tenant for ``user``."""
    # Through MCP a superuser needs the admin scope in a team they manage, like anybody else.
    asks_as_superuser = user.is_superuser and user.parent_user_id is None and not via_mcp.get()
    return asks_as_superuser or bool(await get_managed_tenant_ids(user.id))


async def authorized_create_tenant(tenant_name: str, user: User, select: bool = True) -> UUID:
    """
        Create a tenant for a requester who may: the server's superuser, or somebody who
        manages a tenant already (its owner or an admin). The requester owns the new one.

        Managing counts the way it does everywhere (has_user_management_permission), so an
        agent, or an AI tool connected through MCP without the admin scope, creates none.
    Args:
        tenant_name: Name of the new tenant.
        user: The requester.
        select: Whether the requester works in the new tenant from now on.

    Returns:
        UUID: Id of the new tenant.

    Raises:
        PermissionDeniedError: If the requester is neither.
        EntityAlreadyExistsError: If a tenant of that name exists.
    """
    if not await may_create_tenant(user):
        raise PermissionDeniedError(
            message="Only the server's administrator and the admins of a team can create a team."
        )
    return await create_tenant(
        tenant_name=tenant_name, user_id=user.id, set_as_active_tenant=select
    )
