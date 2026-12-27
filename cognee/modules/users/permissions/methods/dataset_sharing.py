"""What a dialog to share a dataset shows, and saving all it changed at once."""

from dataclasses import dataclass
from typing import Any
from uuid import UUID

from fastapi import status
from sqlalchemy import func, select
from sqlalchemy.exc import NoResultFound
from sqlalchemy.orm import aliased

from cognee.exceptions import CogneeValidationError
from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.call_log.current_call import note_call
from cognee.modules.data.models.Dataset import Dataset
from cognee.modules.users.exceptions import CapabilityDeniedError, PermissionDeniedError
from cognee.modules.users.models import ACL, Permission, Role, User, UserRole
from cognee.modules.users.permissions.permission_types import MANAGE_USERS

from .authorized_get_personal_grants import authorized_get_personal_grants, get_dataset_to_share
from .authorized_give_permission_on_datasets import shared_team_id
from .get_principal import get_principal
from .get_tenant import get_tenant
from .has_user_management_permission import may_manage_users
from .record_shares import record_shares
from .set_grants import set_grants


class InvalidShareChangeError(CogneeValidationError):
    def __init__(self, message: str):
        super().__init__(
            message=message,
            name="InvalidShareChangeError",
            status_code=status.HTTP_400_BAD_REQUEST,
        )


@dataclass(frozen=True)
class ShareChange:
    """What a principal has on the dataset afterwards. No permissions ends the share."""

    principal_id: UUID
    permissions: frozenset[str]


async def _list_accounts(tenant_id: UUID) -> dict[str, dict[str, Any]]:
    """The people, system accounts and agents of a tenant that can use what they are given."""
    from cognee.modules.users.tenants.methods.get_users_in_tenant import list_agents, list_members

    members = {member["id"]: member for member in await list_members(tenant_id)}
    accounts = {
        id_: {
            "id": id_,
            "name": member["name"] if member["kind"] == "system" else member["email"],
            "kind": member["kind"],
            "created_by": None,
            "reads_only": member["access"] == "read",
        }
        for id_, member in members.items()
        if member["kind"] != "agent" and member["account_status"] is None
    }
    # An agent has the level of the person who made it, and works while they may.
    people = {account["name"]: account for account in accounts.values()}
    for agent in await list_agents(tenant_id):
        maker = people.get(agent["created_by"])
        if maker is not None:
            accounts[agent["id"]] = {
                **{key: agent[key] for key in ("id", "name", "created_by")},
                "kind": "agent",
                "reads_only": maker["reads_only"],
            }
    return accounts


async def _describe_team(dataset: Dataset, requester: User, member_count: int) -> dict[str, Any]:
    async with get_relational_engine().get_async_session() as session:
        permissions = await session.scalars(
            select(Permission.name)
            .join(ACL, ACL.permission_id == Permission.id)
            .where(ACL.dataset_id == dataset.id, ACL.principal_id == dataset.tenant_id)
            .distinct()
            .order_by(Permission.name)
        )
        held = list(permissions)
    return {
        "id": str(dataset.tenant_id),
        "name": (await get_tenant(dataset.tenant_id)).name,
        "member_count": member_count,
        "permissions": held,
        "may_share": await may_manage_users(requester.id, dataset.tenant_id),
    }


async def _describe_roles(dataset_id: UUID) -> list[dict[str, Any]]:
    """The roles that have the dataset, by name: people reach it through them without a grant."""
    async with get_relational_engine().get_async_session() as session:
        rows = await session.execute(
            select(Role.id, Role.name, Permission.name)
            .join(ACL, ACL.principal_id == Role.id)
            .join(Permission, Permission.id == ACL.permission_id)
            .where(ACL.dataset_id == dataset_id)
            .distinct()
            .order_by(Role.name, Role.id, Permission.name)
        )
        roles: dict[UUID, dict[str, Any]] = {}
        for role_id, name, permission in rows:
            role = roles.setdefault(
                role_id, {"id": str(role_id), "name": name, "member_count": 0, "permissions": []}
            )
            role["permissions"].append(permission)
        for role_id, count in await session.execute(
            select(UserRole.role_id, func.count())
            .where(UserRole.role_id.in_(roles))
            .group_by(UserRole.role_id)
        ):
            roles[role_id]["member_count"] = count
    return list(roles.values())


async def authorized_get_dataset_sharing(dataset_id: UUID, requester: User) -> dict[str, Any]:
    """Who has the dataset, and whom in its tenant it can be shared with.

    Every member who may share the dataset gets the accounts of the tenant, also without
    managing it: they could not pick anybody otherwise. Nobody reaches the dataset while they
    work in another tenant, whatever they were given.

    Raises:
        PermissionDeniedError: If the requester may not share the dataset, or is no person.
        CapabilityDeniedError: If asked through MCP without the admin scope.
    """
    dataset = await get_dataset_to_share(dataset_id, requester)
    grants = await authorized_get_personal_grants(dataset_id, requester)

    accounts = {} if dataset.tenant_id is None else await _list_accounts(dataset.tenant_id)
    team = None
    if dataset.tenant_id is not None:
        people = sum(account["kind"] == "person" for account in accounts.values())
        team = await _describe_team(dataset, requester, people)

    makers = await _get_makers([UUID(grant["id"]) for grant in grants if grant["kind"] == "agent"])
    given = {grant["id"] for grant in grants}
    return {
        "dataset": {"id": str(dataset.id), "name": dataset.name},
        "team": team,
        "grants": [
            {
                **grant,
                "is_you": grant["id"] == str(requester.id),
                "created_by": makers.get(grant["id"]),
                "reads_only": accounts.get(grant["id"], {}).get("reads_only", False),
            }
            for grant in grants
        ],
        "roles": await _describe_roles(dataset_id),
        "candidates": sorted(
            (account for id_, account in accounts.items() if id_ not in given),
            key=lambda account: (account["name"], account["id"]),
        ),
    }


async def _get_makers(agent_ids: list[UUID]) -> dict[str, str]:
    """The address of the person who made each agent."""
    maker = aliased(User)
    async with get_relational_engine().get_async_session() as session:
        rows = await session.execute(
            select(User.id, maker.email)
            .join(maker, maker.id == User.parent_user_id)
            .where(User.id.in_(agent_ids))
        )
        return {str(id_): email for id_, email in rows}


async def authorized_change_dataset_sharing(
    dataset_id: UUID, changes: list[ShareChange], requester: User
) -> dict[str, Any] | None:
    """Leave each named principal with exactly the given permissions: all changes, or none.

    The rules are those of giving and revoking one permission: whoever may share the dataset
    changes what a person has, giving something to a role or a tenant also takes managing that
    tenant, and the owner keeps every right.

    Returns:
        The sharing afterwards, or None when the requester gave up their right to see it.

    Raises:
        PermissionDeniedError: If the requester may not share the dataset, or is no person.
        CapabilityDeniedError: If something is given to a tenant the requester does not manage.
        InvalidShareChangeError: If the owner is named, or somebody twice.
        EntityNotFoundError: If a principal does not exist.
    """
    dataset = await get_dataset_to_share(dataset_id, requester)
    wanted = {change.principal_id: change.permissions for change in changes}
    if len(wanted) != len(changes):
        raise InvalidShareChangeError("Name each principal once.")
    if dataset.owner_id in wanted:
        raise InvalidShareChangeError("The owner of a dataset always keeps their rights on it.")
    managed_by, names = {}, []
    for principal_id in wanted:
        try:
            principal = await get_principal(principal_id)
        except NoResultFound as error:
            raise EntityNotFoundError(
                message=f"There is nobody with the id {principal_id}."
            ) from error
        managed_by[principal_id] = shared_team_id(principal)
        # A person and an agent have an address; the others are shown by their name.
        names.append(principal.name or principal.email)
    note_call(
        dataset_ids=[dataset_id], tenant_id=dataset.tenant_id, target=", ".join(sorted(names))
    )

    # Asked before the transaction: it holds a lock, and the answers need sessions of their own.
    manages = {
        tenant_id: await may_manage_users(requester.id, tenant_id)
        for tenant_id in {id_ for id_ in managed_by.values() if id_ is not None}
    }
    async with get_relational_engine().get_async_session() as session:
        before = await set_grants(session, dataset_id, wanted)
        for principal_id, tenant_id in managed_by.items():
            if not wanted[principal_id] - before[principal_id]:
                continue
            if tenant_id is not None and not manages[tenant_id]:
                raise CapabilityDeniedError(MANAGE_USERS)
        await record_shares(session, dataset, before, wanted, requester)
        await session.commit()

    if requester.id in wanted and "share" not in wanted[requester.id]:
        try:
            return await authorized_get_dataset_sharing(dataset_id, requester)
        except PermissionDeniedError:
            return None
    return await authorized_get_dataset_sharing(dataset_id, requester)
