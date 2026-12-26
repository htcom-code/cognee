from collections.abc import Iterable, Mapping
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.data.models.Dataset import Dataset

from ...models import ACL, Permission, Role, Tenant, User

# Each includes those before it.
_LEVELS = ("read", "write", "delete")


def _get_level(permissions: Iterable[str]) -> str | None:
    return next((level for level in reversed(_LEVELS) if level in permissions), None)


def _describe(permissions: frozenset[str]) -> str:
    level = _get_level(permissions)
    return ", ".join(word for word in (level, "share" if "share" in permissions else None) if word)


async def get_held_permissions(
    session: AsyncSession, dataset_id: UUID, principal_ids: Iterable[UUID]
) -> dict[UUID, frozenset[str]]:
    held: dict[UUID, set[str]] = {id_: set() for id_ in principal_ids}
    rows = await session.execute(
        select(ACL.principal_id, Permission.name)
        .join(Permission, Permission.id == ACL.permission_id)
        .where(ACL.dataset_id == dataset_id, ACL.principal_id.in_(held))
    )
    for principal_id, name in rows:
        held[principal_id].add(name)
    return {id_: frozenset(names) for id_, names in held.items()}


async def record_shares(
    session: AsyncSession,
    dataset: Dataset,
    before: Mapping[UUID, frozenset[str]],
    after: Mapping[UUID, frozenset[str]],
    requester: User,
) -> None:
    """Add to the audit record, in the caller's transaction, whose rights on a dataset changed.

    People are told of what they got. For a team or a role the row has its name and no person.
    """
    # History and team are read by the approval of accounts, which reads permissions.
    from cognee.modules.users.approval.history import record_event

    team = await session.get(Tenant, dataset.tenant_id) if dataset.tenant_id else None
    for principal_id, permissions in after.items():
        held = before[principal_id]
        if held == permissions:
            continue
        details = {}
        if held:
            details["before"] = _describe(held)
        if permissions:
            details["after"] = _describe(permissions)
        user = await session.get(User, principal_id)
        if user is None:
            other = await session.get(Tenant, principal_id) or await session.get(Role, principal_id)
            details["to"] = other.name
        if not permissions:
            action = "share_ended"
        else:
            # Somebody hears of more, and not of less.
            action = "dataset_shared" if permissions - held else "share_changed"
        record_event(
            session,
            action,
            user=user,
            actor=requester,
            team=team,
            access=_get_level(permissions),
            reason=dataset.name,
            names={"dataset": dataset.name},
            details=details,
        )


async def record_one_share(
    dataset_id: UUID, principal_id: UUID, before: frozenset[str], requester_id: UUID
) -> None:
    """``record_shares`` for a change that is made already."""
    async with get_relational_engine().get_async_session() as session:
        dataset = await session.get_one(Dataset, dataset_id)
        after = await get_held_permissions(session, dataset_id, [principal_id])
        requester = await session.get_one(User, requester_id)
        await record_shares(session, dataset, {principal_id: before}, after, requester)
        await session.commit()
