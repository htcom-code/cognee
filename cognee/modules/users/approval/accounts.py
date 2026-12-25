"""The decisions of server administrators about accounts."""

from typing import Any, Literal
from uuid import UUID

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.models import AccessEvent, TeamJoinRequest, Tenant, User

from .access import REJECTED, WAITING
from .administrators import (
    is_administrator,
    lock_accounts,
    require_administrator,
    require_another_administrator,
)
from .errors import RequestConflictError
from .history import Action, record_event

_ABOUT_STATE = (
    "account_requested",
    "account_added",
    "account_approved",
    "account_rejected",
    "account_blocked",
)


async def _latest_events(session: AsyncSession, user_ids: list[UUID]) -> dict[UUID, AccessEvent]:
    """What last changed the state of each account."""
    latest = (
        select(func.max(AccessEvent.id))
        .where(AccessEvent.user_id.in_(user_ids), AccessEvent.action.in_(_ABOUT_STATE))
        .group_by(AccessEvent.user_id)
    )
    events = await session.scalars(select(AccessEvent).where(AccessEvent.id.in_(latest)))
    return {event.user_id: event for event in events}


async def get_last_reason(user: User) -> str | None:
    """What the administrator wrote with the decision an account is in, or None."""
    async with get_relational_engine().get_async_session() as session:
        event = (await _latest_events(session, [user.id])).get(user.id)
    return event.reason if event is not None and event.action != "account_requested" else None


async def count_waiting_accounts() -> int:
    async with get_relational_engine().get_async_session() as session:
        return await session.scalar(
            select(func.count()).select_from(User).where(User.account_status == WAITING)
        )


async def count_datasets_without_team() -> int:
    """Datasets from before ACCOUNT_APPROVAL was on that nobody reaches while it is."""
    from cognee.modules.data.models import Dataset

    async with get_relational_engine().get_async_session() as session:
        return await session.scalar(
            select(func.count()).select_from(Dataset).where(Dataset.tenant_id.is_(None))
        )


async def list_accounts(requester: User) -> list[dict[str, Any]]:
    """Every person's account: its state, and the teams a waiting one asked for."""
    await require_administrator(requester)
    async with get_relational_engine().get_async_session() as session:
        people = (
            await session.scalars(
                select(User)
                .where(User.parent_user_id.is_(None), User.kind.is_(None))
                .order_by(User.email)
            )
        ).all()
        events = await _latest_events(session, [user.id for user in people])
        teams: dict[UUID, list[str]] = {}
        for user_id, name in await session.execute(
            select(TeamJoinRequest.user_id, Tenant.name)
            .join(Tenant, Tenant.id == TeamJoinRequest.tenant_id)
            .where(TeamJoinRequest.state == "waiting")
            .order_by(Tenant.name)
        ):
            teams.setdefault(user_id, []).append(name)

    def describe(user: User) -> dict[str, Any]:
        event = events.get(user.id)
        if user.account_status is not None:
            state = user.account_status
        else:
            state = "approved" if user.is_active else "inactive"
        return {
            "id": str(user.id),
            "email": user.email,
            "status": state,
            "is_administrator": is_administrator(user),
            "since": event.created_at if event else None,
            "reason": event.reason if event else None,
            "requested_teams": teams.get(user.id, []),
        }

    return [describe(user) for user in people]


async def _change(
    user_id: UUID,
    requester: User,
    action: Action,
    reason: str | None,
    *,
    seen: str | None,
    status: str | None,
) -> None:
    """Move an account from the state the administrator saw to the next one, once."""
    async with get_relational_engine().get_async_session() as session:
        await lock_accounts(session)
        user = await session.get(User, user_id)
        if user is None or user.parent_user_id is not None:
            raise EntityNotFoundError(message="There is no account with this id.")
        # An account switched off in another way is not in a state of ours.
        if user.account_status != seen or (seen is None and not user.is_active):
            raise RequestConflictError("Somebody else has decided about this account already.")
        if status is not None and user.is_superuser:
            await require_another_administrator(session, user_id)
        values: dict[str, Any] = {"account_status": status, "is_active": status is None}
        if status is not None:
            # Approved again, they are a person like any other.
            if user.is_superuser:
                record_event(session, "administrator_removed", user=user, actor=requester)
            values["is_superuser"] = False
        await session.execute(
            update(User.__table__).where(User.__table__.c.id == user_id).values(**values)
        )
        record_event(session, action, user=user, actor=requester, reason=reason)
        await session.commit()


async def approve_account(
    user_id: UUID,
    requester: User,
    reason: str | None = None,
    seen: Literal["waiting", "rejected"] = "waiting",
) -> None:
    """Let the person in. ``seen`` is the state the administrator decided about.

    Raises:
        PermissionDeniedError: If the requester is no administrator.
        EntityNotFoundError: If there is no such person.
        RequestConflictError: If the account is no longer in the state ``seen``.
    """
    await require_administrator(requester)
    await _change(user_id, requester, "account_approved", reason, seen=seen, status=None)


async def reject_account(user_id: UUID, requester: User, reason: str | None = None) -> None:
    """Refuse a waiting account. Raises as ``approve_account``."""
    await require_administrator(requester)
    await _change(user_id, requester, "account_rejected", reason, seen=WAITING, status=REJECTED)


async def block_account(user_id: UUID, requester: User, reason: str | None = None) -> None:
    """Take an approval back. It ends the person's access, and that of their agents, at once.

    Raises as ``approve_account``, and RequestConflictError for the last administrator.
    """
    await require_administrator(requester)
    await _change(user_id, requester, "account_blocked", reason, seen=None, status=REJECTED)


async def ask_again(user: User, message: str | None = None) -> None:
    """A rejected person asks for approval once more.

    Raises:
        RequestConflictError: If the account is not rejected.
    """
    async with get_relational_engine().get_async_session() as session:
        table = User.__table__
        asked = await session.execute(
            update(table)
            .where(table.c.id == user.id, table.c.account_status == REJECTED)
            .values(account_status=WAITING)
        )
        if asked.rowcount == 0:
            raise RequestConflictError("Only a refused account can ask again.")
        record_event(session, "account_requested", user=user, actor=user, reason=message)
        await session.commit()
