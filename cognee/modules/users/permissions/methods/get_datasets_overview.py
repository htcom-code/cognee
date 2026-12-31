from collections import defaultdict
from typing import Any
from uuid import UUID

from sqlalchemy import func, select

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.models import ACL, Permission, User
from cognee.modules.users.system_accounts.kind import account_kind, shown_name
from cognee.shared.pipeline_names import COGNIFY_PIPELINE_NAME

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
    ``has_graph`` says whether at least one of its documents is in its graph, and ``state`` how
    far the graph is, in the words of ``get_build_state``. ``has_code`` says whether code is in
    the graph, of a repository or of a file.
    ``updated_at`` is when its newest document came in, or when it was created.
    ``may_create`` says whether the user may create a dataset there, and ``team_id`` where it is.
    """
    from cognee.modules.cognify.build_state import state_of
    from cognee.modules.cognify.memory_status import get_memory_status
    from cognee.modules.data.methods.get_dataset_data import (
        is_code_condition,
        pending_data_condition,
    )
    from cognee.modules.data.models import Data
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
    shareable = [id_ for id_ in ids if "share" in held[id_]] if await _may_know_shares(user) else []

    async with get_relational_engine().get_async_session() as session:
        # Not the date of the dataset's own row: sharing it changes that one, a document does not.
        documents = {
            dataset_id: (count, newest)
            for dataset_id, count, newest in await session.execute(
                select(Data.dataset_id, func.count(), func.max(Data.created_at))
                .where(Data.dataset_id.in_(ids))
                .group_by(Data.dataset_id)
            )
        }
        # The state of a document stands under the id of its dataset, so each one is asked by itself.
        in_graph = {
            dataset_id: (
                await session.execute(
                    select(func.count(), func.count().filter(is_code_condition()))
                    .select_from(Data)
                    .where(
                        Data.dataset_id == dataset_id,
                        ~pending_data_condition(dataset_id, COGNIFY_PIPELINE_NAME),
                    )
                )
            ).one()
            for dataset_id in documents
        }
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

    memory = await get_memory_status(ids)

    def describe_documents(dataset) -> dict[str, Any]:
        count, newest = documents.get(dataset.id, (0, None))
        done, of_code = in_graph.get(dataset.id, (0, 0))
        return {
            "document_count": count,
            "has_graph": done > 0,
            "has_code": of_code > 0,
            "state": state_of(done, count, memory[str(dataset.id)]),
            "updated_at": (newest or dataset.created_at).isoformat(),
        }

    def describe_shares(dataset) -> dict[str, Any]:
        principals = given[dataset.id]
        others = principals.keys() - {dataset.owner_id, dataset.tenant_id}
        return {
            "team_permissions": sorted(principals.get(dataset.tenant_id, ())),
            "others": len(others),
        }

    return {
        "team_id": str(user.tenant_id) if user.tenant_id else None,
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
                **describe_documents(dataset),
            }
            for dataset in sorted(readable, key=lambda one: (one.name, str(one.id)))
        ],
    }
