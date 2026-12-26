from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from cognee.modules.users.models import User, UserTenant


async def add_verified_account(
    session: AsyncSession,
    email: str,
    hashed_password: str,
    team_id: UUID | None,
    *,
    approved: bool = False,
    added_by: UUID | None = None,
) -> User:
    """Add the account of a person who was shown to own ``email``. The caller commits.

    With ACCOUNT_APPROVAL on it waits for a server administrator unless it is ``approved``.
    ``added_by`` is the person who made it for somebody else.
    """
    from cognee.modules.users.approval.access import WAITING
    from cognee.modules.users.approval.config import account_approval_enabled
    from cognee.modules.users.approval.history import record_event

    enabled = account_approval_enabled()
    waits = enabled and not approved
    user = User(
        email=email.lower(),
        hashed_password=hashed_password,
        is_verified=True,
        tenant_id=team_id,
        is_active=not waits,
        account_status=WAITING if waits else None,
    )
    session.add(user)
    await session.flush()
    if team_id is not None:
        session.add(UserTenant(user_id=user.id, tenant_id=team_id))
    if enabled:
        by_themselves = waits and added_by is None
        actor = await session.get(User, added_by) if added_by else None
        record_event(
            session,
            "account_requested" if by_themselves else "account_added",
            user=user,
            actor=user if by_themselves else actor,
        )
    return user
