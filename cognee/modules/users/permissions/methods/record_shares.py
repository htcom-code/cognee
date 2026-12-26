from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from cognee.modules.data.models.Dataset import Dataset

from ...models import Tenant, User

# Each includes those before it.
_LEVELS = ("read", "write", "delete")


async def record_shares(
    session: AsyncSession,
    dataset: Dataset,
    given: dict[UUID, frozenset[str]],
    requester: User,
) -> None:
    """Add to the history, in the caller's transaction, who got a dataset and what they may do.

    People are told of it. For a team or a role the row has no person.
    """
    # History and team are read by the approval of accounts, which reads permissions.
    from cognee.modules.users.approval.config import account_approval_enabled
    from cognee.modules.users.approval.history import record_event

    if not account_approval_enabled():
        return
    team = await session.get(Tenant, dataset.tenant_id) if dataset.tenant_id else None
    for principal_id, permissions in given.items():
        access = next((level for level in reversed(_LEVELS) if level in permissions), None)
        if access is None:
            continue
        record_event(
            session,
            "dataset_shared",
            user=await session.get(User, principal_id),
            actor=requester,
            team=team,
            access=access,
            reason=dataset.name,
            names={"dataset": dataset.name},
        )
