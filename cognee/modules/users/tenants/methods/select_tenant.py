from uuid import UUID

import sqlalchemy.exc
from fastapi import status
from sqlalchemy import select

from cognee.exceptions import CogneeValidationError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.approval.config import account_approval_enabled
from cognee.modules.users.exceptions import TenantNotFoundError, UserNotFoundError
from cognee.modules.users.methods.get_user import get_user
from cognee.modules.users.models.User import User
from cognee.modules.users.models.UserTenant import UserTenant
from cognee.modules.users.permissions.methods import get_tenant
from cognee.modules.users.system_accounts.kind import SystemAccountError, is_system


async def select_tenant(user_id: UUID, tenant_id: UUID | None) -> User:
    """
        Set the users active tenant to provided tenant.

        If None tenant_id is provided set current Tenant to the default single user-tenant,
        which a server with ACCOUNT_APPROVAL on does not have.
    Args:
        user_id: UUID of the user.
        tenant_id: Id of the tenant.

    Returns:
        None

    """
    db_engine = get_relational_engine()

    # Resolve user + tenant (each opens its own session) BEFORE opening ours, so
    # this request never holds two pooled connections at once — that overlap
    # deadlocks the pool under concurrency (issue #4197 class).
    user = await get_user(user_id)
    tenant = await get_tenant(tenant_id) if tenant_id is not None else None

    if is_system(user):
        raise SystemAccountError("A system account stays in the team it was put into.")

    async with db_engine.get_async_session() as session:
        if tenant_id is None:
            if account_approval_enabled():
                raise CogneeValidationError(
                    message="On this server everybody works in a team.",
                    name="NoPersonalSpaceError",
                    status_code=status.HTTP_400_BAD_REQUEST,
                )
            # If no tenant_id is provided set current Tenant to the single user-tenant
            user.tenant_id = None
            await session.merge(user)
            await session.commit()
            return user

        if not user:
            raise UserNotFoundError
        elif not tenant:
            raise TenantNotFoundError

        # Check if User is part of Tenant
        result = await session.execute(
            select(UserTenant)
            .where(UserTenant.user_id == user.id)
            .where(UserTenant.tenant_id == tenant_id)
        )

        try:
            result = result.scalar_one()
        except sqlalchemy.exc.NoResultFound as e:
            raise TenantNotFoundError("User is not part of the tenant.") from e

        if result:
            # If user is part of tenant update current tenant of user
            user.tenant_id = tenant_id
            await session.merge(user)
            await session.commit()
            return user
