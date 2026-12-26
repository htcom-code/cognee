from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from cognee.modules.data.models.Dataset import Dataset

from ...models import ACL, Permission
from .delete_grants import delete_grants


async def set_grants(
    session: AsyncSession, dataset_id: UUID, wanted: dict[UUID, frozenset[str]]
) -> set[UUID]:
    """Leave each principal in ``wanted`` with exactly its permissions on the dataset.

    Runs in the caller's transaction, and the caller checks who may do it. Returns the
    principals that got a permission they did not have.
    """
    # Two people saving at once: the second one waits, and sees what the first one left.
    await session.execute(select(Dataset.id).where(Dataset.id == dataset_id).with_for_update())
    rows = await session.execute(
        select(ACL.principal_id, Permission.name)
        .join(Permission, Permission.id == ACL.permission_id)
        .where(ACL.dataset_id == dataset_id, ACL.principal_id.in_(wanted))
    )
    given = {
        (principal_id, name) for principal_id, names in wanted.items() for name in names
    } - set(rows.tuples())

    permissions = {
        permission.name: permission for permission in await session.scalars(select(Permission))
    }
    for principal_id, names in wanted.items():
        kept = [permissions[name].id for name in names if name in permissions]
        await delete_grants(
            session,
            ACL.dataset_id == dataset_id,
            ACL.principal_id == principal_id,
            ACL.permission_id.not_in(kept),
        )
    for principal_id, name in given:
        permission = permissions.setdefault(name, Permission(name=name))
        session.add(ACL(principal_id=principal_id, dataset_id=dataset_id, permission=permission))
    if given:
        # The dataset's grant list changed: an OMP export states its new version.
        await session.execute(
            update(Dataset)
            .where(Dataset.id == dataset_id)
            .values(acl_version=Dataset.acl_version + 1)
        )
    return {principal_id for principal_id, _ in given}
