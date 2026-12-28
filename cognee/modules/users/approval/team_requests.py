"""Requests to join a team, and the setting that lets people make them."""

from datetime import datetime, timezone
from typing import Any, Literal
from uuid import UUID, uuid4

from sqlalchemy import and_, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.call_log.current_call import note_call
from cognee.modules.users.models import (
    PrincipalConfiguration,
    TeamJoinRequest,
    Tenant,
    User,
    UserTenant,
)

from .access import REJECTED, AccountNotApprovedError
from .errors import RequestConflictError
from .history import record_event

_NAME = "team_requests"


async def _accepting_teams(session: AsyncSession) -> dict[UUID, Tenant]:
    rows = await session.execute(
        select(Tenant, PrincipalConfiguration.configuration)
        .join(PrincipalConfiguration, PrincipalConfiguration.owner_id == Tenant.id)
        .where(PrincipalConfiguration.name == _NAME)
        .order_by(Tenant.name)
    )
    return {team.id: team for team, settings in rows if settings.get("accepts") is True}


async def team_accepts_requests(tenant_id: UUID) -> bool:
    async with get_relational_engine().get_async_session() as session:
        return tenant_id in await _accepting_teams(session)


async def set_team_accepts_requests(tenant_id: UUID, accepts: bool, requester: User) -> None:
    """List the team to people outside of it, or not. Open requests stay open.

    Raises:
        PermissionDeniedError: If the requester does not manage the team.
    """
    from cognee.modules.users.permissions.methods import has_user_management_permission

    await has_user_management_permission(requester.id, tenant_id)
    async with get_relational_engine().get_async_session() as session:
        team = await session.get(Tenant, tenant_id, with_for_update=True)
        stored = await session.scalar(
            select(PrincipalConfiguration).where(
                PrincipalConfiguration.owner_id == tenant_id, PrincipalConfiguration.name == _NAME
            )
        )
        if (stored is not None and stored.configuration.get("accepts") is True) == accepts:
            return
        if stored is None:
            session.add(
                PrincipalConfiguration(
                    owner_id=tenant_id, name=_NAME, configuration={"accepts": accepts}
                )
            )
        else:
            stored.configuration = {"accepts": accepts}
        action = "team_requests_opened" if accepts else "team_requests_closed"
        record_event(session, action, actor=requester, team=team)
        await session.commit()


async def list_joinable_teams(user: User) -> list[dict[str, str]]:
    """The teams that accept requests and ``user`` is not in: their names, and nothing else."""
    async with get_relational_engine().get_async_session() as session:
        teams = await _accepting_teams(session)
        mine = set(
            await session.scalars(select(UserTenant.tenant_id).where(UserTenant.user_id == user.id))
        )
    return [{"id": str(id_), "name": team.name} for id_, team in teams.items() if id_ not in mine]


async def request_teams(user: User, team_ids: list[UUID], message: str | None = None) -> None:
    """Ask to join each of the teams, or none of them if one cannot be asked.

    Raises:
        AccountNotApprovedError: If the account was rejected.
        EntityNotFoundError: If a team does not accept requests, or does not exist.
        RequestConflictError: If the person is in a team or has asked it already.
    """
    if user.account_status == REJECTED:
        raise AccountNotApprovedError(REJECTED)
    async with get_relational_engine().get_async_session() as session:
        teams = await _accepting_teams(session)
        members = set(
            await session.scalars(select(UserTenant.tenant_id).where(UserTenant.user_id == user.id))
        )
        for team_id in dict.fromkeys(team_ids):
            if team_id not in teams:
                raise EntityNotFoundError(message="This team does not accept requests.")
            if team_id in members:
                raise RequestConflictError("You are in this team already.")
            request = TeamJoinRequest(
                id=uuid4(), user_id=user.id, tenant_id=team_id, message=message
            )
            session.add(request)
            record_event(
                session,
                "team_requested",
                user=user,
                actor=user,
                team=teams[team_id],
                reason=message,
                request_id=request.id,
            )
        note_call(target=", ".join(teams[team_id].name for team_id in dict.fromkeys(team_ids)))
        try:
            await session.commit()
        except IntegrityError as error:
            raise RequestConflictError("You have asked this team already.") from error


def _describe(request: TeamJoinRequest) -> dict[str, Any]:
    return {
        "id": str(request.id),
        "state": request.state,
        "created_at": request.created_at,
        "message": request.message,
        "decided_at": request.decided_at,
        "reason": request.reason,
    }


async def list_own_requests(user: User) -> list[dict[str, Any]]:
    async with get_relational_engine().get_async_session() as session:
        rows = await session.execute(
            select(TeamJoinRequest, Tenant.name)
            .join(Tenant, Tenant.id == TeamJoinRequest.tenant_id)
            .where(TeamJoinRequest.user_id == user.id)
            .order_by(TeamJoinRequest.created_at.desc(), Tenant.name)
        )
        return [
            _describe(request) | {"team": name, "team_id": str(request.tenant_id)}
            for request, name in rows
        ]


async def withdraw_request(user: User, request_id: UUID) -> None:
    """Raises EntityNotFoundError, or RequestConflictError when it was decided already."""
    async with get_relational_engine().get_async_session() as session:
        await _settle(session, request_id, TeamJoinRequest.user_id == user.id, "withdrawn", None)
        team = await session.scalar(
            select(Tenant)
            .join(TeamJoinRequest, TeamJoinRequest.tenant_id == Tenant.id)
            .where(TeamJoinRequest.id == request_id)
        )
        note_call(target=team.name)
        record_event(session, "team_withdrawn", user=user, actor=user, team=team)
        await session.commit()


async def _settle(
    session: AsyncSession, request_id: UUID, condition, state: str, reason: str | None
) -> None:
    """Close an open request. Of two decisions at once the database lets one through."""
    settled = await session.execute(
        update(TeamJoinRequest)
        .where(TeamJoinRequest.id == request_id, TeamJoinRequest.state == "waiting", condition)
        .values(state=state, reason=reason, decided_at=datetime.now(timezone.utc))
        .execution_options(synchronize_session=False)
    )
    if settled.rowcount == 0:
        known = select(TeamJoinRequest.id).where(TeamJoinRequest.id == request_id, condition)
        if await session.scalar(known) is None:
            raise EntityNotFoundError(message="There is no such request.")
        raise RequestConflictError("This request was decided or withdrawn already.")


def _of_team(tenant_id: UUID):
    """A team knows only the requests of approved accounts."""
    approved = select(User.id).where(User.account_status.is_(None), User.is_active.is_(True))
    return and_(TeamJoinRequest.tenant_id == tenant_id, TeamJoinRequest.user_id.in_(approved))


async def count_team_requests(tenant_id: UUID) -> int:
    async with get_relational_engine().get_async_session() as session:
        return await session.scalar(
            select(func.count())
            .select_from(TeamJoinRequest)
            .where(_of_team(tenant_id), TeamJoinRequest.state == "waiting")
        )


async def list_team_requests(tenant_id: UUID, requester: User) -> list[dict[str, Any]]:
    """The open requests to join the team, for its owner and admins, oldest first."""
    from cognee.modules.users.permissions.methods import has_user_management_permission

    await has_user_management_permission(requester.id, tenant_id)
    async with get_relational_engine().get_async_session() as session:
        rows = await session.execute(
            select(TeamJoinRequest, User.email)
            .join(User, User.id == TeamJoinRequest.user_id)
            .where(_of_team(tenant_id), TeamJoinRequest.state == "waiting")
            .order_by(TeamJoinRequest.created_at, User.email)
        )
        return [_describe(request) | {"email": email} for request, email in rows]


async def decide_team_request(
    tenant_id: UUID,
    request_id: UUID,
    requester: User,
    *,
    access: Literal["read", "write"] | None,
    reason: str | None = None,
) -> None:
    """Accept a request with ``access``, or reject it with None.

    Raises:
        PermissionDeniedError: If the requester does not manage the team.
        EntityNotFoundError: If the team has no such request.
        RequestConflictError: If it was decided or withdrawn already.
    """
    from cognee.modules.users.permissions.methods import has_user_management_permission

    await has_user_management_permission(requester.id, tenant_id)
    accepted = access is not None
    async with get_relational_engine().get_async_session() as session:
        state = "accepted" if accepted else "rejected"
        await _settle(session, request_id, _of_team(tenant_id), state, reason)
        user = await session.scalar(
            select(User)
            .join(TeamJoinRequest, TeamJoinRequest.user_id == User.id)
            .where(TeamJoinRequest.id == request_id)
        )
        team = await session.get(Tenant, tenant_id)
        note_call(target=user.email)
        if accepted:
            if await session.get(UserTenant, (user.id, tenant_id)) is None:
                session.add(UserTenant(user_id=user.id, tenant_id=tenant_id, access=access))
            await _start_in_team(session, user.id, tenant_id)
        record_event(
            session,
            "team_accepted" if accepted else "team_rejected",
            user=user,
            actor=requester,
            team=team,
            access=access,
            reason=reason,
            request_id=request_id,
        )
        await session.commit()


async def _start_in_team(session: AsyncSession, user_id: UUID, tenant_id: UUID) -> None:
    """Outside of a team there is nothing to use, so the first one is where the person works.

    Somebody who works in a team already changes to this one when they want to.
    """
    table = User.__table__
    await session.execute(
        update(table)
        .where(table.c.id == user_id, table.c.tenant_id.is_(None))
        .values(tenant_id=tenant_id)
    )


async def note_member_added(
    session: AsyncSession, user_id: UUID, tenant_id: UUID, actor_id: UUID, access: str
):
    """An admin added the person directly: their open request to the team is answered with it."""
    await _start_in_team(session, user_id, tenant_id)
    await session.execute(
        update(TeamJoinRequest)
        .where(
            TeamJoinRequest.user_id == user_id,
            TeamJoinRequest.tenant_id == tenant_id,
            TeamJoinRequest.state == "waiting",
        )
        .values(state="accepted", decided_at=datetime.now(timezone.utc))
        .execution_options(synchronize_session=False)
    )
    await _note_member(session, "member_added", user_id, tenant_id, actor_id, access)


async def note_member_removed(
    session: AsyncSession,
    user_id: UUID,
    tenant_id: UUID,
    actor_id: UUID,
    ended: list[tuple[Literal["connection_ended", "key_revoked"], str | None]],
):
    """``ended`` are the connections and keys that went with the membership, by name."""
    await _note_member(session, "member_removed", user_id, tenant_id, actor_id)
    for action, name in ended:
        await _note_member(session, action, user_id, tenant_id, actor_id, reason=name)


async def _note_member(
    session,
    action,
    user_id: UUID,
    tenant_id: UUID,
    actor_id: UUID,
    access: str | None = None,
    reason: str | None = None,
) -> None:
    record_event(
        session,
        action,
        user=await session.get(User, user_id),
        actor=await session.get(User, actor_id),
        team=await session.get(Tenant, tenant_id),
        access=access,
        reason=reason,
    )
