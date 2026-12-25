from uuid import UUID

from sqlalchemy import select

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.models import UserTenant
from cognee.modules.users.permissions.methods.has_user_management_permission import (
    may_manage_users,
)


async def get_managed_tenant_ids(requester_id: UUID) -> list[UUID]:
    """The tenants the requester is in and may manage with the current request.

    An agent manages none, and a request through MCP only those that gave it the admin scope.
    """
    async with get_relational_engine().get_async_session() as session:
        tenant_ids = (
            await session.scalars(
                select(UserTenant.tenant_id).where(UserTenant.user_id == requester_id)
            )
        ).all()
    # Asked after our session is closed: may_manage_users opens its own.
    return [
        tenant_id for tenant_id in tenant_ids if await may_manage_users(requester_id, tenant_id)
    ]
