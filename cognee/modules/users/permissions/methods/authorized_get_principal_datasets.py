from uuid import UUID

from cognee.modules.data.models import Dataset
from cognee.modules.users.exceptions import PermissionDeniedError, RoleNotFoundError
from cognee.modules.users.methods import get_signed_in_user
from cognee.modules.users.permissions.methods.get_principal import get_principal
from cognee.modules.users.permissions.methods.get_principal_datasets import (
    get_principal_datasets,
)
from cognee.modules.users.permissions.methods.get_user_role_names_in_tenant import (
    get_user_role_names_in_tenant,
)
from cognee.modules.users.permissions.methods.has_user_management_permission import (
    has_user_management_permission,
)
from cognee.modules.users.permissions.methods.require_tenant_membership import (
    require_tenant_membership,
)


async def authorized_get_principal_datasets(
    principal_id: UUID,
    permission_name: str,
    requester_id: UUID,
    tenant_id: UUID | None = None,
) -> list[Dataset]:
    """
        Return the datasets a principal holds a permission on, if the requester
        is allowed to ask about that principal.

        A principal is a user, a role or a tenant, and each answers to a
        different rule:

        * user — themselves, or anyone if they can manage users in the tenant.
        * role — a role of this tenant they are a member of, or any role of it
          if they can manage users.
        * tenant — only the tenant that is asked about.

        That is the tenant the requester is currently in, unless they name
        another one they belong to: every rule above is then applied in that
        tenant. Results are narrowed to it, so a principal that spans tenants
        never discloses another tenant's datasets.
    Args:
        principal_id: Id of the principal whose datasets are requested
        permission_name: Name of the permission to list ("read", "write", ...)
        requester_id: Id of the user making the request
        tenant_id: Tenant to ask in, instead of the one the requester is in

    Returns:
        list[Dataset]: The principal's datasets within that tenant.

    Raises:
        PermissionDeniedError: If the requester may not ask about this principal.
        RoleNotFoundError: If the role is not part of that tenant.
        AccessLimitedError: If MCP is switched off for the requester in a tenant they name.
        UserNotFoundError: If the requester does not exist.
    """
    from cognee.modules.users.team_access import AccessLimitedError, get_content_level

    requester = await get_signed_in_user(requester_id)
    if tenant_id is None or tenant_id == requester.tenant_id:
        tenant_id = requester.tenant_id
    else:
        # The check before each request (check_request_access) was about the current tenant.
        await require_tenant_membership(requester_id, tenant_id)
        level = await get_content_level(requester, tenant_id)
        if level == "off":
            raise AccessLimitedError(level)

    principal = await get_principal(principal_id)

    if principal.type == "user":
        if principal.id != requester_id:
            await has_user_management_permission(requester_id, tenant_id)
    elif principal.type == "role":
        # Scoped before the membership test so a role id from another tenant is
        # indistinguishable from one that does not exist.
        if principal.tenant_id != tenant_id:
            raise RoleNotFoundError(message="Role not found for this tenant.")
        # Role names are unique per tenant, so matching on name is a membership
        # test. Members may ask about their own roles; everyone else needs the
        # tenant-wide permission, which raises when absent.
        if principal.name not in await get_user_role_names_in_tenant(requester_id, tenant_id):
            await has_user_management_permission(requester_id, tenant_id)
    elif principal.type == "tenant":
        if principal.id != tenant_id:
            raise PermissionDeniedError(
                message="User is not authorized to read datasets of another tenant"
            )
    else:
        raise PermissionDeniedError(message=f"Unsupported principal type: {principal.type}")

    datasets = await get_principal_datasets(principal, permission_name)

    return [dataset for dataset in datasets if dataset.tenant_id == tenant_id]
