"""Adding people who have an account to a team: whom to pick from, and adding them at once."""

from dataclasses import dataclass
from typing import Any, Literal
from uuid import UUID

from fastapi import status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from cognee.exceptions import CogneeValidationError
from cognee.infrastructure.databases.exceptions import (
    EntityAlreadyExistsError,
    EntityNotFoundError,
)
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.call_log.current_call import note_call
from cognee.modules.data.models.Dataset import Dataset
from cognee.modules.users.approval.config import account_approval_enabled
from cognee.modules.users.capabilities.methods.grant_capability import insert_grants
from cognee.modules.users.exceptions import PermissionDeniedError
from cognee.modules.users.models import ACL, Permission, User
from cognee.modules.users.models.UserTenant import UserTenant
from cognee.modules.users.permissions.methods import (
    get_all_user_permission_datasets,
    get_tenant,
    has_user_management_permission,
)
from cognee.modules.users.permissions.methods.record_shares import record_shares
from cognee.modules.users.permissions.methods.set_grants import set_grants
from cognee.modules.users.permissions.permission_types import MANAGE_USERS


class DatasetNotShareableError(CogneeValidationError):
    """Its own status, so that a dialog can tell it from an account that is gone (404)."""

    def __init__(self):
        super().__init__(
            message="One of these datasets is gone, or you cannot share it in this team any more.",
            name="DatasetNotShareableError",
            status_code=status.HTTP_410_GONE,
        )


@dataclass(frozen=True)
class NewMember:
    user_id: UUID
    access: Literal["read", "write", "admin"] = "read"


@dataclass(frozen=True)
class NewMemberShare:
    """A dataset that every new member gets personally, with these permissions."""

    dataset_id: UUID
    permissions: frozenset[str]


def _approved_people():
    """The accounts of people that may use the server: no agent, and no system account."""
    return select(User.id, User.email).where(
        User.parent_user_id.is_(None),
        User.kind.is_(None),
        User.account_status.is_(None),
        User.is_active.is_(True),
    )


async def get_datasets_to_share(tenant_id: UUID, requester: User) -> dict[UUID, Dataset]:
    """Those of the tenant. None while the requester works in another tenant."""
    datasets = await get_all_user_permission_datasets(requester, "share")
    return {dataset.id: dataset for dataset in datasets if dataset.tenant_id == tenant_id}


async def get_new_member_choices(tenant_id: UUID, requester: User) -> dict[str, Any]:
    """The approved accounts outside of the tenant, and what can be shared with them, by name.

    Raises:
        PermissionDeniedError: If the requester cannot manage users in the tenant.
    """
    await has_user_management_permission(requester.id, tenant_id)
    tenant = await get_tenant(tenant_id)
    datasets = await get_datasets_to_share(tenant_id, requester)

    async with get_relational_engine().get_async_session() as session:
        members = select(UserTenant.user_id).where(UserTenant.tenant_id == tenant_id)
        people = await session.execute(
            _approved_people()
            .where(User.id.not_in(members), User.id != tenant.owner_id)
            .order_by(User.email)
        )
        accounts = [{"id": str(id_), "email": email} for id_, email in people]
        owners = dict(
            (
                await session.execute(
                    select(User.id, User.email).where(
                        User.id.in_({dataset.owner_id for dataset in datasets.values()})
                    )
                )
            )
            .tuples()
            .all()
        )
        with_all: dict[UUID, list[str]] = {}
        for dataset_id, permission in await session.execute(
            select(ACL.dataset_id, Permission.name)
            .join(Permission, Permission.id == ACL.permission_id)
            .where(ACL.principal_id == tenant_id, ACL.dataset_id.in_(datasets))
            .distinct()
            .order_by(Permission.name)
        ):
            with_all.setdefault(dataset_id, []).append(permission)
    return {
        "team": {"id": str(tenant.id), "name": tenant.name},
        "accounts": accounts,
        "may_make_admins": tenant.owner_id == requester.id,
        "datasets": [
            {
                "id": str(dataset.id),
                "name": dataset.name,
                "owner": owners.get(dataset.owner_id),
                "team_permissions": with_all.get(dataset.id, []),
            }
            for dataset in sorted(datasets.values(), key=lambda one: (one.name, str(one.id)))
        ],
    }


async def insert_members(
    session: AsyncSession, tenant_id: UUID, members: list[NewMember], actor_id: UUID
) -> None:
    """Add people to a tenant in a transaction of the caller's, who has checked them.

    Raises:
        EntityAlreadyExistsError: If somebody is in the tenant already.
    """
    from cognee.modules.users.approval.team_requests import note_member_added

    for member in members:
        # The capability says who is an admin; the column keeps the level below it.
        access = "write" if member.access == "admin" else member.access
        session.add(UserTenant(user_id=member.user_id, tenant_id=tenant_id, access=access))
    try:
        await session.flush()
    except IntegrityError as error:
        raise EntityAlreadyExistsError(
            message="One of these people is in the team already."
        ) from error
    for member in members:
        if member.access == "admin":
            await insert_grants(session, member.user_id, tenant_id, [MANAGE_USERS], actor_id)
        if account_approval_enabled():
            await note_member_added(session, member.user_id, tenant_id, actor_id, member.access)


async def add_new_members(
    tenant_id: UUID,
    members: list[NewMember],
    shares: list[NewMemberShare],
    requester: User,
) -> None:
    """Add the people with their levels, and give each of them the datasets: all, or nothing.

    Raises:
        PermissionDeniedError: If the requester cannot manage users in the tenant, or makes an
            admin without owning it.
        DatasetNotShareableError: If a dataset is gone or the requester may not share it.
        CogneeValidationError: If nobody is named, or somebody or a dataset twice.
        EntityNotFoundError: If an account does not exist or is not approved.
        EntityAlreadyExistsError: If somebody is in the tenant already.
    """
    permissions = {share.dataset_id: share.permissions for share in shares}
    note_call(tenant_id=tenant_id, dataset_ids=permissions)
    await has_user_management_permission(requester.id, tenant_id)
    tenant = await get_tenant(tenant_id)
    user_ids = {member.user_id for member in members}
    if not members or len(user_ids) != len(members) or len(permissions) != len(shares):
        raise CogneeValidationError(
            message="Name at least one person, and each person and dataset only once.",
            name="InvalidNewMembersError",
            status_code=status.HTTP_400_BAD_REQUEST,
        )
    if tenant.owner_id != requester.id and any(member.access == "admin" for member in members):
        raise PermissionDeniedError(message="Only the owner of the team can make an admin.")
    if permissions:
        may_share = await get_datasets_to_share(tenant_id, requester)
        if not permissions.keys() <= may_share.keys():
            raise DatasetNotShareableError()

    async with get_relational_engine().get_async_session() as session:
        people = dict(
            (await session.execute(_approved_people().where(User.id.in_(user_ids)))).tuples().all()
        )
        if people.keys() != user_ids:
            raise EntityNotFoundError(
                message="One of these accounts does not exist or is not approved."
            )
        note_call(target=", ".join(sorted(people.values())))
        await insert_members(session, tenant_id, members, requester.id)
        # In one order, so that two of these at once do not wait for each other.
        for dataset_id in sorted(permissions):
            wanted = dict.fromkeys(user_ids, permissions[dataset_id])
            given = await set_grants(session, dataset_id, wanted)
            await record_shares(
                session, may_share[dataset_id], {id_: wanted[id_] for id_ in given}, requester
            )
        await session.commit()
