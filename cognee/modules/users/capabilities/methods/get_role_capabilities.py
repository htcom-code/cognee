from uuid import UUID

from sqlalchemy import select

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.models import PrincipalCapability
from cognee.modules.users.permissions.permission_types import CAPABILITY_TYPES


async def get_role_capabilities(role_id: UUID, tenant_id: UUID) -> set[str]:
    """
        Return every capability a member receives by being in this role.

        That is the capabilities granted to the role itself, whatever it is called.

        Capabilities granted to the tenant are not included: every member holds
        those already, so the role adds nothing on top of them.
    Args:
        role_id: Id of the role.
        tenant_id: Id of the tenant that owns the role.

    Returns:
        set[str]: Capability names the role carries.
    """
    db_engine = get_relational_engine()

    async with db_engine.get_async_session() as session:
        result = await session.execute(
            select(PrincipalCapability.capability).where(
                PrincipalCapability.principal_id == role_id,
                PrincipalCapability.tenant_id == tenant_id,
            )
        )
        capabilities = {row[0] for row in result.all()}

    # A name that fell out of the catalog gates nothing, so it must not block
    # an assignment either.
    return capabilities & CAPABILITY_TYPES
