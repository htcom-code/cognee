from sqlalchemy import select

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.models import User
from cognee.modules.users.models.Tenant import Tenant
from cognee.modules.users.models.UserTenant import UserTenant


async def get_user_tenants(user: User):
    """The tenants a user belongs to, whether the user owns each, and their level in it.

    "access" is what the user may do there at most without MCP: "read", "write" or "admin".
    """
    from cognee.modules.users.team_access import get_own_level

    db_engine = get_relational_engine()
    async with db_engine.get_async_session() as session:
        tenant_results = await session.execute(
            select(Tenant)
            .join(UserTenant, Tenant.id == UserTenant.tenant_id)
            .where(UserTenant.user_id == user.id)
        )
        tenants = tenant_results.scalars().all()

    # get_own_level opens sessions of its own: asked after ours is closed, so the request
    # never holds two pooled connections at once.
    return [
        {
            "id": str(tenant.id),
            "name": tenant.name,
            "is_owner": tenant.owner_id == user.id,
            "access": await get_own_level(user, tenant.id),
        }
        for tenant in tenants
    ]
