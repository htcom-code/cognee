from collections import defaultdict
from typing import Any
from uuid import UUID

from sqlalchemy import select

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.models import ACL, Permission, User
from cognee.modules.users.system_accounts.kind import account_kind, shown_name

from .get_all_user_permission_datasets import get_all_user_permission_datasets
from .has_user_management_permission import may_manage_users

_PERMISSIONS = ("read", "write", "delete", "share")


async def _may_know_shares(user: User) -> bool:
    """The rule of ``get_dataset_to_share``, for the tenant the user works in."""
    from cognee.modules.users.team_access import via_mcp

    if account_kind(user) != "person":
        return False
    if not via_mcp.get():
        return True
    return user.tenant_id is not None and await may_manage_users(user.id, user.tenant_id)


async def get_datasets_overview(user: User) -> dict[str, Any]:
    """The datasets the user reads where they work now, as a list of them shows them, by name.

    ``shared`` says with whom, to people who may share the dataset; it is None for others.
    ``may_create`` says whether the user may create a dataset there.
    """
    from cognee.modules.data.methods.get_dataset_data import count_datasets_data
    from cognee.modules.users.approval.access import works_without_team
    from cognee.modules.users.team_access import get_content_level

    held: dict[UUID, list[str]] = defaultdict(list)
    readable = []
    for permission in _PERMISSIONS:
        datasets = await get_all_user_permission_datasets(user, permission)
        if permission == "read":
            readable = datasets
        for dataset in datasets:
            held[dataset.id].append(permission)
    ids = [dataset.id for dataset in readable]
    counts = await count_datasets_data(ids)
    shareable = [id_ for id_ in ids if "share" in held[id_]] if await _may_know_shares(user) else []

    async with get_relational_engine().get_async_session() as session:
        owners = {
            owner.id: shown_name(owner)
            for owner in await session.scalars(
                select(User).where(User.id.in_({dataset.owner_id for dataset in readable}))
            )
        }
        given = defaultdict(lambda: defaultdict(set))
        for dataset_id, principal_id, permission in await session.execute(
            select(ACL.dataset_id, ACL.principal_id, Permission.name)
            .join(Permission, Permission.id == ACL.permission_id)
            .where(ACL.dataset_id.in_(shareable))
        ):
            given[dataset_id][principal_id].add(permission)

    def describe_shares(dataset) -> dict[str, Any]:
        principals = given[dataset.id]
        others = principals.keys() - {dataset.owner_id, dataset.tenant_id}
        return {
            "team_permissions": sorted(principals.get(dataset.tenant_id, ())),
            "others": len(others),
        }

    return {
        "may_create": not works_without_team(user)
        and await get_content_level(user, user.tenant_id) == "write",
        "datasets": [
            {
                "id": str(dataset.id),
                "name": dataset.name,
                "owner": owners.get(dataset.owner_id),
                "is_yours": dataset.owner_id == user.id,
                "permissions": held[dataset.id],
                "shared": describe_shares(dataset) if dataset.id in shareable else None,
                "document_count": counts[dataset.id],
                "updated_at": (dataset.updated_at or dataset.created_at).isoformat(),
            }
            for dataset in sorted(readable, key=lambda one: (one.name, str(one.id)))
        ],
    }
