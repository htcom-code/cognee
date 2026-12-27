"""The decisions of server administrators about accounts."""

from dataclasses import dataclass
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.call_log.current_call import note_call
from cognee.modules.users.exceptions import PermissionDeniedError
from cognee.modules.users.models import AccessEvent, TeamJoinRequest, Tenant, User, UserTenant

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


@dataclass(frozen=True)
class TeamPlace:
    """A team that somebody is added to, and what they may do there."""

    tenant_id: UUID
    access: Literal["read", "write", "admin"] = "read"


async def _latest_events(session: AsyncSession, user_ids: list[UUID]) -> dict[UUID, AccessEvent]:
    """What last changed the state of each account."""
    latest = (
        select(func.max(AccessEvent.id))
        .where(AccessEvent.user_id.in_(user_ids), AccessEvent.action.in_(_ABOUT_STATE))
        .group_by(AccessEvent.user_id)
    )
    events = await session.scalars(select(AccessEvent).where(AccessEvent.id.in_(latest)))
    return {event.user_id: event for event in events}


async def get_own_state(user: User) -> dict[str, Any]:
    """Since when the account is in its state, and what the administrator wrote with it."""
    async with get_relational_engine().get_async_session() as session:
        event = (await _latest_events(session, [user.id])).get(user.id)
    decided = event is not None and event.action != "account_requested"
    return {
        "since": event.created_at if event else None,
        "reason": event.reason if decided else None,
    }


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
    """Every person's account: its state, its teams, and what they asked for."""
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
        requested = await _teams_by_person(
            session,
            select(TeamJoinRequest.user_id, Tenant.id, Tenant.name, _OWNER)
            .join(Tenant, Tenant.id == TeamJoinRequest.tenant_id)
            .where(TeamJoinRequest.state == "waiting"),
        )
        teams = await _teams_by_person(
            session,
            select(UserTenant.user_id, Tenant.id, Tenant.name, _OWNER).join(
                Tenant, Tenant.id == UserTenant.tenant_id
            ),
        )

    def describe(user: User) -> dict[str, Any]:
        event = events.get(user.id)
        if user.account_status is not None:
            state = user.account_status
        else:
            state = "approved" if user.is_active else "inactive"
        asked = event is not None and event.action == "account_requested"
        return {
            "id": str(user.id),
            "email": user.email,
            "status": state,
            "is_administrator": is_administrator(user),
            "since": event.created_at if event else None,
            "reason": event.reason if event and not asked else None,
            "message": event.reason if event and asked else None,
            "teams": teams.get(user.id, []),
            "requested_teams": requested.get(user.id, []),
        }

    return [describe(user) for user in people]


# Two teams may have the same name. Who owns one tells them apart.
_OWNER = select(User.email).where(User.id == Tenant.owner_id).scalar_subquery()


async def _teams_by_person(session: AsyncSession, query) -> dict[UUID, list[dict[str, str]]]:
    teams: dict[UUID, list[dict[str, str]]] = {}
    for user_id, id_, name, owner in await session.execute(query.order_by(Tenant.name, Tenant.id)):
        teams.setdefault(user_id, []).append({"id": str(id_), "name": name, "owner": owner})
    return teams


async def list_all_teams(requester: User) -> list[dict[str, Any]]:
    """The teams of the server, by name, and in which of them the requester can make admins.

    ``owner`` is the address of who owns the team.
    """
    await require_administrator(requester)
    async with get_relational_engine().get_async_session() as session:
        teams = await session.execute(select(Tenant, _OWNER).order_by(Tenant.name, Tenant.id))
        return [
            {
                "id": str(team.id),
                "name": team.name,
                "owner": owner,
                "may_make_admins": team.owner_id == requester.id,
            }
            for team, owner in teams
        ]


async def _put_in_teams(
    session: AsyncSession, user_id: UUID, places: list[TeamPlace], requester: User
) -> None:
    from cognee.modules.users.tenants.methods.new_members import NewMember, insert_members

    owners = dict(
        (
            await session.execute(
                select(Tenant.id, Tenant.owner_id).where(
                    Tenant.id.in_({place.tenant_id for place in places})
                )
            )
        )
        .tuples()
        .all()
    )
    joined = set(
        await session.scalars(select(UserTenant.tenant_id).where(UserTenant.user_id == user_id))
    )
    for place in dict.fromkeys(places):
        if place.tenant_id not in owners:
            raise EntityNotFoundError(message="One of these teams does not exist.")
        if place.access == "admin" and owners[place.tenant_id] != requester.id:
            raise PermissionDeniedError(message="Only the owner of a team can make an admin.")
        # Somebody approved again kept their places, with what they may do there.
        if place.tenant_id not in joined:
            await insert_members(
                session, place.tenant_id, [NewMember(user_id, place.access)], requester.id
            )


async def _get_account(session: AsyncSession, user_id: UUID, seen: str | None) -> User:
    """The account, while it is in the state the administrator saw. None is approved."""
    user = await session.get(User, user_id)
    if user is None or user.parent_user_id is not None:
        raise EntityNotFoundError(message="There is no account with this id.")
    # An account switched off in another way is not in a state of ours.
    if user.account_status != seen or (seen is None and not user.is_active):
        raise RequestConflictError("Somebody else has decided about this account already.")
    return user


async def _add_places(user_id: UUID, requester: User, places: list[TeamPlace]) -> None:
    async with get_relational_engine().get_async_session() as session:
        await lock_accounts(session)
        user = await _get_account(session, user_id, None)
        note_call(target=user.email)
        await _put_in_teams(session, user_id, places, requester)
        await session.commit()


async def _change(
    user_id: UUID,
    requester: User,
    action: Action,
    reason: str | None,
    *,
    seen: str | None,
    status: str | None,
    places: list[TeamPlace] | None = None,
) -> None:
    """Move an account from the state the administrator saw to the next one, once."""
    async with get_relational_engine().get_async_session() as session:
        await lock_accounts(session)
        user = await _get_account(session, user_id, seen)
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
        if places:
            await _put_in_teams(session, user_id, places, requester)
        await session.commit()


async def approve_account(
    user_id: UUID,
    requester: User,
    reason: str | None = None,
    seen: Literal["waiting", "rejected", "approved"] = "waiting",
    places: list[TeamPlace] | None = None,
) -> None:
    """Let the person in, and into the teams of ``places``: all of it, or nothing.

    An administrator of the server picks from all of its teams. ``seen`` is the state they
    decided about; an account that is "approved" already only gets the teams. Requests of the
    person to other teams stay for those teams to answer.

    Raises:
        PermissionDeniedError: If the requester is no administrator, or makes the person an
            admin of a team that is not theirs.
        EntityNotFoundError: If there is no such person or team.
        RequestConflictError: If the account is no longer in the state ``seen``.
    """
    await require_administrator(requester)
    note_call(tenant_id=places[0].tenant_id if places and len(places) == 1 else None)
    if seen == "approved":
        await _add_places(user_id, requester, places or [])
        return
    await _change(
        user_id, requester, "account_approved", reason, seen=seen, status=None, places=places
    )


async def reject_account(user_id: UUID, requester: User, reason: str | None = None) -> None:
    """Refuse a waiting account. Raises as ``approve_account``."""
    await require_administrator(requester)
    await _change(user_id, requester, "account_rejected", reason, seen=WAITING, status=REJECTED)


async def block_account(user_id: UUID, requester: User, reason: str | None = None) -> None:
    """Take an approval back. It ends the person's access, and that of their agents, at once.

    Raises as ``approve_account``, and LastAdministratorError.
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
