from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import selectinload

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.models import PrincipalCapability, Role, User, UserTenant
from cognee.modules.users.permissions.methods.get_tenant import get_tenant
from cognee.modules.users.permissions.methods.has_user_management_permission import (
    has_user_management_permission,
)
from cognee.modules.users.permissions.permission_types import MANAGE_USERS
from cognee.modules.users.team_access.levels import stored_mcp_scope


async def get_users_in_tenant(tenant_id: UUID, user: User):
    # Ensure the requesting user has permission to view tenant users
    # TODO: Consider if regular users should be able to see the list of users in the tenant
    await has_user_management_permission(user.id, tenant_id)

    tenant = await get_tenant(tenant_id)

    db_engine = get_relational_engine()
    async with db_engine.get_async_session() as session:
        query = (
            select(User, UserTenant.access, UserTenant.mcp_scope, UserTenant.mcp_admin)
            .join(UserTenant, User.id == UserTenant.user_id)
            .where(UserTenant.tenant_id == tenant_id)
            .options(selectinload(User.roles.and_(Role.tenant_id == tenant_id)))
        )

        result = await session.execute(query)
        users = result.unique().all()

        grants = await session.execute(
            select(PrincipalCapability.principal_id, PrincipalCapability.capability)
            .where(PrincipalCapability.tenant_id == tenant_id)
            .order_by(PrincipalCapability.capability)
        )
        capabilities: dict[UUID, list[str]] = {}
        for principal_id, capability in grants.all():
            capabilities.setdefault(principal_id, []).append(capability)

        # Format response
        user_data = []
        for u, access, mcp_scope, mcp_admin in users:
            # The rule of get_effective_capabilities, for all members at once.
            manages = u.id == tenant.owner_id or any(
                MANAGE_USERS in capabilities.get(principal_id, [])
                for principal_id in (tenant_id, u.id, *(role.id for role in u.roles))
            )
            level = "admin" if manages and u.parent_user_id is None else access or "write"
            scope = stored_mcp_scope(mcp_scope, mcp_admin)
            user_data.append(
                {
                    "id": str(u.id),
                    "email": u.email,
                    "roles": [{"id": str(role.id), "name": role.name} for role in u.roles],
                    "is_owner": u.id == tenant.owner_id,
                    # Granted to the person, not through a role or the tenant.
                    "capabilities": capabilities.get(u.id, []),
                    # The person's level, and the scope set for their AI tools (team_access);
                    # no "mcp_scope" is the team's default. The admin scope of somebody who
                    # no longer manages does nothing more than "write".
                    "access": level,
                    "mcp_scope": "write" if scope == "admin" and level != "admin" else scope,
                    # "waiting" or "rejected" for somebody who cannot use the server (yet).
                    "account_status": u.account_status,
                    "parent_user_id": str(u.parent_user_id) if u.parent_user_id else None,
                }
            )

    return user_data
