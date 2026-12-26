from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import and_, false, func, or_, select

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.data.models import Dataset
from cognee.modules.users.methods.get_visible_user_ids import get_visible_user_ids
from cognee.modules.users.models import ACL, Permission, Role, Tenant, User, UserRole, UserTenant
from cognee.modules.users.permissions.methods import may_manage_users
from cognee.modules.users.system_accounts.kind import shown_name_column

from ..keeping import get_call_days, oldest_call
from ..models import CallLog


async def _manages_team(user: User) -> bool:
    return user.tenant_id is not None and await may_manage_users(user.id, user.tenant_id)


async def _dataset_names(
    session, reader_ids: list[UUID], dataset_ids: set[UUID]
) -> tuple[dict[UUID, str], set[UUID]]:
    """The names the reader may see, and the ids of all these datasets that still exist.

    Unlike a search, not only of the team the reader works in: their own calls in another of
    their teams name its datasets too.
    """
    existing = set(
        (await session.scalars(select(Dataset.id).where(Dataset.id.in_(dataset_ids)))).all()
    )
    team_ids = select(UserTenant.tenant_id).where(UserTenant.user_id.in_(reader_ids))
    role_ids = (
        select(UserRole.role_id)
        .join(Role, Role.id == UserRole.role_id)
        .where(UserRole.user_id.in_(reader_ids), Role.tenant_id.in_(team_ids))
    )
    readable = await session.execute(
        select(Dataset.id, Dataset.name)
        .join(ACL, ACL.dataset_id == Dataset.id)
        .join(Permission, Permission.id == ACL.permission_id)
        .where(
            Dataset.id.in_(dataset_ids),
            Permission.name == "read",
            or_(
                ACL.principal_id.in_(reader_ids),
                ACL.principal_id.in_(team_ids),
                ACL.principal_id.in_(role_ids),
            ),
        )
    )
    return {row.id: row.name for row in readable}, existing


def _is_before(created_at: datetime, id_: UUID):
    return or_(
        CallLog.created_at < created_at, and_(CallLog.created_at == created_at, CallLog.id < id_)
    )


async def get_calls(
    user: User,
    *,
    since: datetime | None = None,
    source: str | None = None,
    success: bool | None = None,
    user_id: UUID | None = None,
    connection_id: UUID | None = None,
    limit: int = 50,
    offset: int = 0,
    after: UUID | None = None,
) -> dict[str, Any]:
    """The calls ``user`` may see, newest first.

    Everybody sees their own, in every team and in none. Who manages the members of the team
    they work in also sees the calls made in that team, and in no other. ``after`` is the last
    call the reader has, for reading on while new ones come in.
    """
    own_ids = await get_visible_user_ids(user.id)
    sees_team = await _manages_team(user)
    visible = CallLog.user_id.in_(own_ids)
    if sees_team:
        visible = or_(visible, CallLog.tenant_id == user.tenant_id)

    conditions = [visible]
    # The purge runs once an hour; what is due is gone for the reader now.
    if (days := await get_call_days()) is not None:
        conditions.append(CallLog.created_at >= oldest_call(days))
    if since is not None:
        conditions.append(CallLog.created_at >= since)
    if source is not None:
        conditions.append(CallLog.source == source)
    if success is not None:
        conditions.append(CallLog.success.is_(success))
    if user_id is not None:
        conditions.append(CallLog.user_id == user_id)
    if connection_id is not None:
        conditions.append(CallLog.connection_id == connection_id)
    where = and_(*conditions)

    async with get_relational_engine().get_async_session() as session:
        total = await session.scalar(select(func.count()).select_from(CallLog).where(where))
        people = None
        if sees_team:
            found = await session.execute(
                select(User.id, shown_name_column())
                .where(User.id.in_(select(CallLog.user_id).where(visible)))
                .order_by(shown_name_column())
            )
            people = [{"id": id_, "email": email} for id_, email in found.tuples()]
        if after is not None:
            last = await session.get(CallLog, after)
            # It was deleted by age by now, and so was what came before it.
            where = false() if last is None else and_(where, _is_before(last.created_at, last.id))
        rows = (
            await session.execute(
                select(CallLog, shown_name_column(), Tenant.name.label("team"))
                .outerjoin(User, User.id == CallLog.user_id)
                .outerjoin(Tenant, Tenant.id == CallLog.tenant_id)
                .where(where)
                .order_by(CallLog.created_at.desc(), CallLog.id.desc())
                .limit(limit + 1)
                .offset(offset)
            )
        ).all()
        rows, has_more = rows[:limit], len(rows) > limit
        used = {UUID(value) for call, _, _ in rows for value in call.dataset_ids}
        names, existing = await _dataset_names(session, own_ids, used) if used else ({}, set())

    def describe(dataset_id: UUID) -> dict[str, str | None]:
        if dataset_id in names:
            return {"state": "readable", "name": names[dataset_id]}
        return {"state": "private" if dataset_id in existing else "deleted", "name": None}

    return {
        "sees_team": sees_team,
        "people": people,
        "total": total,
        "has_more": has_more,
        "calls": [
            {
                "id": str(call.id),
                "created_at": call.created_at,
                "user_email": email,
                "team": team,
                "source": call.source,
                "action": call.action,
                "tool": call.tool,
                "datasets": [describe(UUID(value)) for value in call.dataset_ids],
                "target": call.target,
                "success": call.success,
                "problem": call.problem or (None if call.success else "unknown"),
                "duration_ms": call.duration_ms,
            }
            for call, email, team in rows
        ],
    }
