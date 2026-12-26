from uuid import UUID

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.models import Principal
from cognee.modules.users.permissions.methods import (
    get_principal,
    get_specific_user_permission_datasets,
    give_permission_on_dataset,
)
from cognee.modules.users.permissions.methods.has_user_management_permission import (
    has_user_management_permission,
)
from cognee.modules.users.permissions.methods.record_shares import (
    get_held_permissions,
    record_one_share,
)


def shared_team_id(principal: Principal) -> UUID | None:
    """The tenant whose members a grant to this principal reaches; None for one person."""
    if principal.type == "tenant":
        return principal.id
    return principal.tenant_id if principal.type == "role" else None


async def authorized_give_permission_on_datasets(
    principal_id: UUID, dataset_ids: list[UUID] | UUID, permission_name: str, owner_id: UUID
):
    """
        Give permission to certain datasets to a user, a role or a tenant.
        The request owner must have the necessary permission to share the datasets.
        Sharing with a role or a whole tenant is managing that tenant, so it also needs
        has_user_management_permission there; sharing with one person does not.
    Args:
        principal_id: Id of user to whom datasets are shared
        dataset_ids: Ids of datasets to share
        permission_name: Name of permission to give
        owner_id: Id of the request owner

    Returns:
        None
    """
    # If only a single dataset UUID is provided transform it to a list
    if not isinstance(dataset_ids, list):
        dataset_ids = [dataset_ids]

    principal = await get_principal(principal_id)

    # Check if request owner has permission to share dataset access
    datasets = await get_specific_user_permission_datasets(owner_id, "share", dataset_ids)

    team_id = shared_team_id(principal)
    if team_id is not None:
        await has_user_management_permission(owner_id, team_id)

    # TODO: Do we want to enforce sharing of datasets to only be between users of the same tenant?
    for dataset in datasets:
        async with get_relational_engine().get_async_session() as session:
            before = await get_held_permissions(session, dataset.id, [principal.id])
        await give_permission_on_dataset(principal, dataset.id, permission_name)
        await record_one_share(dataset.id, principal.id, before[principal.id], owner_id)
