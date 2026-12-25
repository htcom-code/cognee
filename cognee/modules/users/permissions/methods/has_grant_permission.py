from uuid import UUID

from cognee.modules.users.exceptions import CapabilityDeniedError
from cognee.modules.users.permissions.methods.get_effective_capabilities import (
    get_effective_capabilities,
)


async def has_grant_permission(
    requester_id: UUID, tenant_id: UUID, grant_type: str, log_level: str = "ERROR"
) -> bool:
    """
    Check if requester holds a capability in a tenant.

    The requester is allowed if the capability was granted to the tenant, to
    one of their roles in it, or to them personally in it. The tenant owner
    holds every capability, so they always pass.

    Reuse this for every operation a capability gates, so each one is
    authorized the same way. has_user_management_permission is this check for
    MANAGE_USERS.

    Args:
        requester_id: Id of the user making the request.
        tenant_id: Id of the tenant.
        grant_type: Capability the operation needs, from CAPABILITY_TYPES.
        log_level: level for the denial's log line; see
            has_user_management_permission.

    Returns:
        True if the requester holds the capability in the tenant.

    Raises:
        CapabilityDeniedError: If the requester does not hold it, is an agent, or
            asks through MCP without the admin scope (McpAdminScopeError).
        TenantNotFoundError: If the tenant does not exist.
    """
    if grant_type not in await get_effective_capabilities(requester_id, tenant_id):
        raise CapabilityDeniedError(grant_type, log_level=log_level)

    # Holding the capability is not all: an agent never manages, and an AI tool connected
    # through MCP only with the admin scope.
    from cognee.modules.users.team_access.levels import require_managing_request

    await require_managing_request(requester_id, tenant_id, log_level=log_level)
    return True
