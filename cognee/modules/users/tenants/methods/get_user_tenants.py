from sqlalchemy import func, select

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.models import User
from cognee.modules.users.models.Tenant import Tenant
from cognee.modules.users.models.UserTenant import UserTenant
from cognee.modules.users.system_accounts.kind import account_kind


async def get_user_tenants(user: User):
    """The tenants a user belongs to, whether the user owns each, and their level in it.

    "access" is what the user may do there at most without MCP: "read", "write" or "admin".
    "owner" is the address of who owns it, for a person to know whom to ask, and None for others.
    "member_count" (without agents, as get_users_in_tenant is shown) and "waiting_requests" to
    join are None unless the current request may manage the tenant.
    """
    from cognee.modules.users.approval.team_requests import count_team_requests
    from cognee.modules.users.permissions.methods import get_managed_tenant_ids
    from cognee.modules.users.team_access import get_own_level

    managed = await get_managed_tenant_ids(user.id)

    db_engine = get_relational_engine()
    async with db_engine.get_async_session() as session:
        tenant_results = await session.execute(
            select(Tenant, User.email)
            .join(UserTenant, Tenant.id == UserTenant.tenant_id)
            .outerjoin(User, User.id == Tenant.owner_id)
            .where(UserTenant.user_id == user.id)
        )
        tenants = tenant_results.all()
        members = dict(
            (
                await session.execute(
                    select(UserTenant.tenant_id, func.count())
                    .join(User, User.id == UserTenant.user_id)
                    .where(UserTenant.tenant_id.in_(managed), User.parent_user_id.is_(None))
                    .group_by(UserTenant.tenant_id)
                )
            )
            .tuples()
            .all()
        )

    # These open sessions of their own: asked after ours is closed, so the request
    # never holds two pooled connections at once.
    return [
        {
            "id": str(tenant.id),
            "name": tenant.name,
            "owner": owner if account_kind(user) == "person" else None,
            "is_owner": tenant.owner_id == user.id,
            "access": await get_own_level(user, tenant.id),
            "member_count": members.get(tenant.id),
            "waiting_requests": (
                await count_team_requests(tenant.id) if tenant.id in managed else None
            ),
        }
        for tenant, owner in tenants
    ]
