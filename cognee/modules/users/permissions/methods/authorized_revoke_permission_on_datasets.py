from uuid import UUID

from cognee.modules.call_log.current_call import note_call
from cognee.modules.users.permissions.methods import (
    get_principal,
    get_specific_user_permission_datasets,
)
from cognee.modules.users.permissions.methods.authorized_give_permission_on_datasets import (
    shared_team_id,
)
from cognee.modules.users.permissions.methods.has_user_management_permission import (
    may_manage_users,
)
from cognee.modules.users.permissions.methods.revoke_permission_on_dataset import (
    revoke_permission_on_dataset,
)


async def authorized_revoke_permission_on_datasets(
    principal_id: UUID, dataset_ids: list[UUID] | UUID, permission_name: str, owner_id: UUID
):
    """
    Revoke permission on datasets from a principal.
    The request owner must have share permission on the datasets, or manage the
    tenant the grant is for: whoever manages a tenant can take back what was
    shared with all of it or with one of its roles, whoever shared it.

    Args:
        principal_id: Id of the principal whose permission is revoked
        dataset_ids: Ids of datasets to revoke permission on
        permission_name: Name of permission to revoke
        owner_id: Id of the request owner
    """
    if not isinstance(dataset_ids, list):
        dataset_ids = [dataset_ids]

    principal = await get_principal(principal_id)

    team_id = shared_team_id(principal)
    if team_id is not None and await may_manage_users(owner_id, team_id):
        note_call(dataset_ids=dataset_ids, tenant_id=team_id)
    else:
        datasets = await get_specific_user_permission_datasets(owner_id, "share", dataset_ids)
        dataset_ids = [dataset.id for dataset in datasets]

    for dataset_id in dataset_ids:
        await revoke_permission_on_dataset(principal, dataset_id, permission_name)
