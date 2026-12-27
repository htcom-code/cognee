from uuid import UUID

from cognee.modules.users.connections.credential import ConnectionLimitError
from cognee.modules.users.exceptions import CapabilityDeniedError
from cognee.modules.users.permissions.methods.has_grant_permission import has_grant_permission
from cognee.modules.users.permissions.permission_types import MANAGE_USERS


async def has_user_management_permission(
    requester_id: UUID, tenant_id: UUID, log_level: str = "ERROR"
) -> bool:
    """
    Check if requester is allowed to manage users for a tenant.

    The requester is allowed if they hold the MANAGE_USERS capability in this
    tenant, granted to the tenant, to one of their roles in it or to them
    personally. The tenant owner holds every capability. An agent never passes,
    nor does a request through MCP without the admin scope.

    Reuse this across all user management endpoints (list users, assign/remove
    roles, add/remove users from tenant, etc.) for consistent authorization.

    Args:
        requester_id: Id of the user making the request.
        tenant_id: Id of the tenant.
        log_level: level for the denial's ``PermissionDeniedError`` log line.
            Defaults to "ERROR" (a denial here is normally the caller
            attempting something they should not). Pass "DEBUG" for a caller
            that uses this as a routine membership check rather than a gate
            on a mutation — e.g. deciding which read-only view to render —
            where "not an administrator" is an expected outcome, not an
            error. Same precedent as
            ``get_specific_user_permission_datasets``.

    Returns:
        True if the requester has permission to manage users for the tenant.

    Raises:
        CapabilityDeniedError: If the requester is not authorized. It is a
            PermissionDeniedError, so callers catching that keep working.
        TenantNotFoundError: If the tenant does not exist.
    """
    return await has_grant_permission(requester_id, tenant_id, MANAGE_USERS, log_level=log_level)


async def may_manage_users(requester_id: UUID, tenant_id: UUID) -> bool:
    """has_user_management_permission as an answer, for where a no is an ordinary outcome."""
    try:
        return await has_user_management_permission(requester_id, tenant_id, log_level="DEBUG")
    except (CapabilityDeniedError, ConnectionLimitError):
        return False
