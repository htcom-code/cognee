from uuid import UUID

from cognee.modules.users.capabilities.methods.get_role_capabilities import get_role_capabilities
from cognee.modules.users.capabilities.methods.get_unheld_capabilities import (
    get_unheld_capabilities,
)
from cognee.modules.users.exceptions import PermissionDeniedError
from cognee.modules.users.permissions.methods import has_grant_permission
from cognee.modules.users.permissions.permission_types import (
    GRANT_CAPABILITIES,
    REVOKE_CAPABILITIES,
)


async def require_role_capabilities(requester_id: UUID, role_id: UUID, tenant_id: UUID) -> None:
    """
        Refuse to hand out a role that carries capabilities the requester does
        not hold themselves.

        MANAGE_USERS lets a requester assign roles. Without this rule it would
        also let them reach every other capability in the tenant: add
        themselves to a role that holds GRANT_CAPABILITIES. A role that
        carries capabilities is handed out on the terms of a direct grant
        (authorized_grant_capability): the requester needs GRANT_CAPABILITIES
        and each capability the role carries, whoever the role is given to.
        So an admin cannot make another one through a role.
    Args:
        requester_id: Id of the user assigning the role.
        role_id: Id of the role being assigned.
        tenant_id: Id of the tenant that owns the role.

    Raises:
        PermissionDeniedError: If the role carries capabilities and the requester
            lacks one of those or GRANT_CAPABILITIES. The message names all missing.
    """
    role_capabilities = await get_role_capabilities(role_id, tenant_id)
    if not role_capabilities:
        return
    missing = await get_unheld_capabilities(
        requester_id, tenant_id, role_capabilities | {GRANT_CAPABILITIES}
    )

    if missing:
        raise PermissionDeniedError(
            message="User cannot assign a role that carries capabilities they do not hold: "
            + ", ".join(missing)
        )


async def require_role_revocation(requester_id: UUID, role_id: UUID, tenant_id: UUID) -> None:
    """
    Refuse to take away a role that carries capabilities, from one member or
    by deleting it, to a requester who may not revoke capabilities.

    Raises:
        CapabilityDeniedError: If the role carries capabilities and the requester
            does not hold REVOKE_CAPABILITIES.
    """
    if await get_role_capabilities(role_id, tenant_id):
        await has_grant_permission(requester_id, tenant_id, REVOKE_CAPABILITIES)
