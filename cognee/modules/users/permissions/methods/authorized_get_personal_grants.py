from collections import defaultdict
from typing import Any
from uuid import UUID

from sqlalchemy import select

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.data.models.Dataset import Dataset
from cognee.modules.users.exceptions import PermissionDeniedError
from cognee.modules.users.models import ACL, Permission, Role, User, UserRole, UserTenant
from cognee.modules.users.permissions.methods.has_user_management_permission import (
    has_user_management_permission,
)
from cognee.modules.users.system_accounts.kind import account_kind, agent_label, shown_name


async def get_dataset_to_share(dataset_id: UUID, requester: User) -> Dataset:
    """The dataset, for a person who may share it and so may know who has it.

    Raises:
        PermissionDeniedError: If the requester may not share the dataset, or is no person.
        CapabilityDeniedError: If asked through MCP without the admin scope.
    """
    from cognee.modules.data.methods import get_authorized_dataset
    from cognee.modules.users.team_access import via_mcp

    if account_kind(requester) != "person":
        raise PermissionDeniedError(message="Only a person can see who a dataset is shared with.")
    dataset = await get_authorized_dataset(requester, dataset_id, "share")
    if dataset is None:
        raise PermissionDeniedError(message="You cannot share this dataset.")
    if via_mcp.get():
        if dataset.tenant_id is None:
            raise PermissionDeniedError(
                message="Who a dataset is shared with is shown through MCP in a team only."
            )
        await has_user_management_permission(requester.id, dataset.tenant_id)
    return dataset


async def authorized_get_personal_grants(dataset_id: UUID, requester: User) -> list[dict[str, Any]]:
    """
        Who was given a dataset personally, and what: people, agents and system accounts.

        For the people who may share the dataset. It tells the addresses of others, so an
        agent or a system account never gets it, whatever was shared with it, and a request
        through MCP needs what listing a tenant's members needs there: the admin scope.

        What everybody in the tenant or in a role was given is not listed. "still_through"
        says by what else each of them reads the dataset: "team", "role", or "agent", an
        agent of their own.
    Args:
        dataset_id: Id of the dataset.
        requester: The user who asks.

    Returns:
        list: Each {"id", "name", "kind", "is_owner", "permissions", "still_through"}, the
        owner first and then by name.

    Raises:
        PermissionDeniedError: If the requester may not share the dataset, or is no person.
        CapabilityDeniedError: If asked through MCP without the admin scope.
    """
    dataset = await get_dataset_to_share(dataset_id, requester)

    async with get_relational_engine().get_async_session() as session:
        given: dict[UUID, list[str]] = defaultdict(list)
        rows = await session.execute(
            select(ACL.principal_id, Permission.name)
            .join(Permission, Permission.id == ACL.permission_id)
            .where(ACL.dataset_id == dataset_id)
            .order_by(Permission.name)
        )
        for principal_id, permission in rows:
            given[principal_id].append(permission)
        readers = {principal_id for principal_id, held in given.items() if "read" in held}

        # Tenants and roles are principals too: only the users among them are listed.
        users = (await session.scalars(select(User).where(User.id.in_(given)))).all()
        user_ids = [user.id for user in users]
        through: dict[UUID, list[str]] = defaultdict(list)
        ways = {
            "team": select(UserTenant.user_id).where(
                UserTenant.user_id.in_(user_ids),
                UserTenant.tenant_id == dataset.tenant_id,
                UserTenant.tenant_id.in_(readers),
            ),
            "role": select(UserRole.user_id)
            .join(Role, Role.id == UserRole.role_id)
            .where(
                UserRole.user_id.in_(user_ids),
                Role.id.in_(readers),
                Role.tenant_id == dataset.tenant_id,
            ),
            "agent": select(User.parent_user_id).where(
                User.parent_user_id.in_(user_ids), User.id.in_(readers)
            ),
        }
        for way, query in ways.items():
            for user_id in (await session.scalars(query.distinct())).all():
                through[user_id].append(way)

    grants = []
    for user in users:
        kind = account_kind(user)
        grants.append(
            {
                "id": str(user.id),
                "name": agent_label(user.email) if kind == "agent" else shown_name(user),
                "kind": kind,
                "is_owner": user.id == dataset.owner_id,
                "permissions": given[user.id],
                "still_through": through[user.id],
            }
        )
    return sorted(grants, key=lambda grant: (not grant["is_owner"], grant["name"], grant["id"]))
