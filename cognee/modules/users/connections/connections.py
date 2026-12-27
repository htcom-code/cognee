"""The connections of a person, and for server administrators those of everybody."""

import os
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.call_log.current_call import note_call
from cognee.modules.users.approval.administrators import is_administrator, require_administrator
from cognee.modules.users.models import McpConnection, Tenant, User, UserTenant
from cognee.modules.users.models.UserApiKey import UserApiKey
from cognee.modules.users.system_accounts.kind import agent_label
from cognee.modules.users.team_access import get_mcp_level, get_own_level, get_team_mcp_settings

from .browser import works_for
from .credential import as_utc, is_past
from .methods import get_connection_methods
from .requests import (
    TooWideError,
    end_after,
    list_own_requests,
    list_waiting_requests,
    record_connection,
)


async def get_teams(user: User) -> list[dict[str, Any]]:
    """The teams a connection can be made for, whether the person may write there, and what the
    team lets AI tools do for them: ``mcp.scope`` holds with every limit counted in.

    ``owner`` is the address of who owns the team, as two teams may have the same name.
    """
    async with get_relational_engine().get_async_session() as session:
        teams = (
            await session.execute(
                select(Tenant.id, Tenant.name, User.email)
                .join(UserTenant, UserTenant.tenant_id == Tenant.id)
                .outerjoin(User, User.id == Tenant.owner_id)
                .where(UserTenant.user_id == user.id)
                .order_by(Tenant.name, Tenant.id)
            )
        ).all()
    return [
        {
            "id": str(id_),
            "name": name,
            "owner": owner,
            "may_write": await get_own_level(user, id_) != "read",
            "mcp": {
                "enabled": (await get_team_mcp_settings(id_)).enabled,
                "scope": await get_mcp_level(user, id_),
            },
        }
        for id_, name, owner in teams
    ]


def _describe(
    row: McpConnection | UserApiKey, holder: User, owner: User, team: Tenant | None
) -> dict[str, Any]:
    is_key = isinstance(row, UserApiKey)
    is_agent = holder.id != owner.id
    ended = is_past(row.expires_at) if is_key else not works_for(row, holder)
    return {
        "id": str(row.id),
        "name": row.name or (agent_label(holder.email) if is_agent else None),
        "tool": agent_label(holder.email) if is_agent else None if is_key else row.tool,
        "method": "key" if is_key else "browser",
        "team": {"id": str(team.id), "name": team.name} if team else None,
        # Not made for one team: it works where the person does at the time.
        "follows_team": row.tenant_id is None,
        # No limit of its own: whatever the person may do.
        "access": row.access or "write",
        "key_start": row.label.rstrip("*") if is_key and row.label else None,
        "state": "expired" if ended else "active",
        "issued_at": row.created_at,
        "expires_at": row.expires_at,
        "last_used_at": row.last_used_at,
        "owner_email": owner.email,
    }


async def _list(condition=None) -> list[dict[str, Any]]:
    """Newest first. System accounts have a page of their own."""
    holder, owner = aliased(User), aliased(User)
    found = []
    async with get_relational_engine().get_async_session() as session:
        for model in (McpConnection, UserApiKey):
            query = (
                select(model, holder, owner, Tenant)
                .join(holder, holder.id == model.user_id)
                # Whoever made an agent has its keys.
                .join(owner, owner.id == func.coalesce(holder.parent_user_id, holder.id))
                # Without a team of its own a key works where its holder does.
                .outerjoin(Tenant, Tenant.id == func.coalesce(model.tenant_id, holder.tenant_id))
                .where(holder.kind.is_(None))
            )
            if condition is not None:
                query = query.where(condition(owner))
            found += [_describe(*row) for row in (await session.execute(query)).unique()]
    # Keys from before their time was kept have none, and are the oldest.
    return sorted(
        found, key=lambda one: (one["issued_at"] is not None, str(one["issued_at"])), reverse=True
    )


async def list_connections(user: User) -> dict[str, Any]:
    """Everything the page of the person shows."""
    return {
        "connections": await _list(lambda owner: owner.id == user.id),
        "requests": await list_own_requests(user),
        "methods": (await get_connection_methods()).model_dump(),
        "teams": await get_teams(user),
        "address": os.getenv("MCP_PUBLIC_URL", "").strip() or None,
        "administers": is_administrator(user),
    }


async def list_everybodys_connections(requester: User) -> dict[str, Any]:
    """The connections of everybody, and the requests that wait.

    A team comes with its owner, as two teams may have the same name. The lists of a person leave
    the owner out: they may hold a team the person is no longer in.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
    """
    await require_administrator(requester)
    found = {"connections": await _list(), "requests": await list_waiting_requests()}
    async with get_relational_engine().get_async_session() as session:
        owners = await session.execute(
            select(Tenant.id, User.email).join(User, User.id == Tenant.owner_id)
        )
        owner_of = {str(team_id): email for team_id, email in owners}
    for one in found["connections"] + found["requests"]:
        if one["team"] is not None:
            one["team"]["owner"] = owner_of.get(one["team"]["id"])
    return found


async def _get(session: AsyncSession, connection_id: UUID, owner: User | None):
    """The connection with its holder: one of ``owner``, or anybody's.

    Raises:
        EntityNotFoundError: If there is none. A system account's key is not one.
    """
    for model in (McpConnection, UserApiKey):
        query = (
            select(model, User)
            .join(User, User.id == model.user_id)
            .where(model.id == connection_id, User.kind.is_(None))
        )
        if owner is not None:
            query = query.where(func.coalesce(User.parent_user_id, User.id) == owner.id)
        if (found := (await session.execute(query)).unique().first()) is not None:
            return found
    raise EntityNotFoundError(message="There is no such connection.")


async def rename_connection(connection_id: UUID, name: str, user: User) -> None:
    """Raises EntityNotFoundError if the person has no such connection."""
    async with get_relational_engine().get_async_session() as session:
        connection, _ = await _get(session, connection_id, user)
        connection.name = name
        note_call(target=name)
        await session.commit()


async def set_connection_expiry(connection_id: UUID, days: int | None, user: User) -> None:
    """Let it end ``days`` from now, or never with None.

    Raises:
        EntityNotFoundError: If the person has no such connection.
        TooWideError: If new ones need an approval and this would make it last longer.
    """
    methods = await get_connection_methods()
    async with get_relational_engine().get_async_session() as session:
        connection, _ = await _get(session, connection_id, user)
        method = methods.key if isinstance(connection, UserApiKey) else methods.browser
        expires_at = end_after(days)
        if method.needs_approval and not is_administrator(user):
            ends = connection.expires_at
            # Shorter than what it has, and not a new life for one that ended.
            if is_past(ends) or (
                ends is not None and (expires_at is None or as_utc(ends) < expires_at)
            ):
                raise TooWideError()
        connection.expires_at = expires_at
        note_call(target=connection.name)
        await session.commit()


async def end_connection(connection_id: UUID, requester: User, *, of_anybody: bool = False) -> None:
    """End it. The next request made with it is refused.

    Raises:
        PermissionDeniedError: With ``of_anybody``, if the requester is no server administrator.
        EntityNotFoundError: If there is none, or it is not the requester's.
    """
    if of_anybody:
        await require_administrator(requester)
    async with get_relational_engine().get_async_session() as session:
        connection, holder = await _get(session, connection_id, None if of_anybody else requester)
        note_call(target=connection.name or holder.email)
        await record_connection(
            session, "connection_ended", holder, requester, connection.tenant_id, connection.name
        )
        await session.delete(connection)
        await session.commit()
