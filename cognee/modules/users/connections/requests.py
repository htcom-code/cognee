"""Requests for a connection, where a server administrator wants to be asked first."""

import asyncio
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID, uuid4

from fastapi import status
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from cognee.exceptions import CogneeValidationError
from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.call_log.current_call import note_call
from cognee.modules.users.api_key.create_api_key import build_api_key_row, require_room_for_key
from cognee.modules.users.api_key.exceptions import ApiKeyCreationError
from cognee.modules.users.approval.administrators import require_administrator
from cognee.modules.users.approval.config import account_approval_enabled
from cognee.modules.users.approval.errors import RequestConflictError
from cognee.modules.users.approval.history import Action, record_event
from cognee.modules.users.models import ConnectionRequest, Tenant, User, UserTenant
from cognee.modules.users.models.UserApiKey import UserApiKey
from cognee.modules.users.team_access import get_own_level

from .methods import Method, MethodRefusedError, get_connection_methods


class TooWideError(CogneeValidationError):
    """More than was asked for, approved, or than the person may do."""

    # In the response, so that a client can tell this apart from a malformed request.
    error_code = "too_wide"

    def __init__(self):
        super().__init__(
            message="This is more than what was asked for or approved.",
            name="TooWideError",
            status_code=status.HTTP_400_BAD_REQUEST,
        )


class TooManyKeysError(RequestConflictError):
    """The person has as many API keys as they may."""

    error_code = "too_many_keys"

    def __init__(self):
        super().__init__("You have reached the maximum number of API keys.")


def end_after(days: int | None) -> datetime | None:
    return None if days is None else datetime.now(timezone.utc) + timedelta(days=days)


def is_within(access: str, days: int | None, most_access: str, most_days: int | None) -> bool:
    return (access == "read" or most_access == "write") and (
        most_days is None or (days is not None and days <= most_days)
    )


async def require_team_terms(user: User, tenant_id: UUID, access: str) -> None:
    """Raises EntityNotFoundError outside of the team, and TooWideError beyond one's own level."""
    async with get_relational_engine().get_async_session() as session:
        if await session.get(UserTenant, (user.id, tenant_id)) is None:
            raise EntityNotFoundError(message="You are not in this team.")
    if access == "write" and await get_own_level(user, tenant_id) == "read":
        raise TooWideError()


async def record_connection(
    session: AsyncSession,
    action: Action,
    user: User,
    actor: User,
    tenant_id: UUID | None,
    name: str | None,
    access: str | None = None,
    *,
    request_id: UUID | None = None,
    names: dict[str, Any] | None = None,
) -> None:
    """``names`` is what a notification says that the history does not (``record_event``)."""
    if account_approval_enabled():
        record_event(
            session,
            action,
            user=user,
            actor=actor,
            team=await session.get(Tenant, tenant_id) if tenant_id else None,
            access=access,
            reason=name,
            request_id=request_id,
            names=names,
        )


async def add_request(
    user: User,
    *,
    method: Method,
    name: str,
    purpose: str | None,
    tenant_id: UUID,
    access: str,
    days: int | None,
    returns_to: str | None = None,
) -> None:
    """Raises CogneeValidationError if it does not say what the connection is for."""
    if not (purpose or "").strip():
        raise CogneeValidationError(
            message="Say what the connection is for.",
            name="InvalidConnectionRequestError",
            status_code=status.HTTP_400_BAD_REQUEST,
        )
    async with get_relational_engine().get_async_session() as session:
        request = ConnectionRequest(
            id=uuid4(),
            user_id=user.id,
            tenant_id=tenant_id,
            method=method,
            name=name,
            returns_to=returns_to,
            purpose=purpose,
            access=access,
            days=days,
        )
        session.add(request)
        note_call(target=name)
        await record_connection(
            session,
            "connection_requested",
            user,
            user,
            tenant_id,
            name,
            access,
            request_id=request.id,
            names={"tool": name, "message": purpose},
        )
        await session.commit()


async def ask_for_key(
    user: User, *, name: str, purpose: str | None, tenant_id: UUID, access: str, days: int | None
) -> str | None:
    """A new key, or None when the request for it waits for an administrator.

    Raises:
        MethodRefusedError: If keys are switched off.
        EntityNotFoundError: If the person is not in the team.
        TooWideError: If they may only read there.
        TooManyKeysError: If they have as many keys as they may.
    """
    settings = (await get_connection_methods()).key
    if not settings.on:
        raise MethodRefusedError("key", settings)
    await require_team_terms(user, tenant_id, access)
    if settings.needs_approval:
        await add_request(
            user,
            method="key",
            name=name,
            purpose=purpose,
            tenant_id=tenant_id,
            access=access,
            days=days,
        )
        return None
    row, key = await _new_key(user, name, tenant_id, access, days)
    async with get_relational_engine().get_async_session() as session:
        await _save_key(session, user, row)
        await session.commit()
    return key


async def _new_key(
    user: User, name: str, tenant_id: UUID, access: str, days: int | None
) -> tuple[UserApiKey, str]:
    try:
        await require_room_for_key(user)
    except ApiKeyCreationError:
        raise TooManyKeysError() from None
    # In a thread: hashing a key is slow on purpose.
    row, key = await asyncio.to_thread(build_api_key_row, user.id, name)
    row.tenant_id, row.access, row.expires_at = tenant_id, access, end_after(days)
    return row, key


async def _save_key(session: AsyncSession, user: User, row: UserApiKey) -> None:
    session.add(row)
    note_call(target=row.name)
    await record_connection(
        session, "connection_made", user, user, row.tenant_id, row.name, row.access
    )


def _describe(request: ConnectionRequest, email: str, team: Tenant) -> dict[str, Any]:
    approved = request.state == "approved"
    return {
        "id": str(request.id),
        "name": request.name,
        "method": request.method,
        "purpose": request.purpose,
        "team": {"id": str(team.id), "name": team.name},
        "access": request.access,
        "days": request.days,
        "by_email": email,
        "asked_at": request.created_at,
        "state": request.state,
        "reason": request.reason,
        "given": {"access": request.given_access, "days": request.given_days} if approved else None,
    }


async def _list(*conditions) -> list[dict[str, Any]]:
    async with get_relational_engine().get_async_session() as session:
        rows = await session.execute(
            select(ConnectionRequest, User.email, Tenant)
            .join(User, User.id == ConnectionRequest.user_id)
            .join(Tenant, Tenant.id == ConnectionRequest.tenant_id)
            .where(*conditions)
            .order_by(ConnectionRequest.created_at, ConnectionRequest.id)
        )
        return [_describe(*row) for row in rows]


async def list_own_requests(user: User) -> list[dict[str, Any]]:
    """Those that wait or were answered, the oldest first, until they are used or put away."""
    return await _list(ConnectionRequest.user_id == user.id, ConnectionRequest.state != "closed")


async def list_waiting_requests() -> list[dict[str, Any]]:
    return await _list(ConnectionRequest.state == "waiting")


async def change_state(
    session: AsyncSession, request_id: UUID, states: tuple[str, ...], condition=None, **values
) -> ConnectionRequest:
    """Of two changes at once the database lets one through."""
    where = [ConnectionRequest.id == request_id]
    if condition is not None:
        where.append(condition)
    changed = await session.execute(
        update(ConnectionRequest)
        .where(*where, ConnectionRequest.state.in_(states))
        .values(**values)
        .execution_options(synchronize_session=False)
    )
    request = await session.scalar(select(ConnectionRequest).where(*where))
    if request is None:
        raise EntityNotFoundError(message="There is no such request.")
    if changed.rowcount == 0:
        raise RequestConflictError("This request was decided or withdrawn already.")
    return request


async def collect_key(request_id: UUID, user: User) -> str:
    """The key of an approved request, made now and shown this once.

    Raises:
        EntityNotFoundError: If the person has no such request, or left the team.
        RequestConflictError: If it is not approved, or its key was collected.
        TooWideError: If they may only read in the team by now.
    """
    own_key = (ConnectionRequest.user_id == user.id) & (ConnectionRequest.method == "key")
    async with get_relational_engine().get_async_session() as session:
        request = await session.scalar(
            select(ConnectionRequest).where(ConnectionRequest.id == request_id, own_key)
        )
    if request is None:
        raise EntityNotFoundError(message="There is no such request.")
    if request.state != "approved":
        raise RequestConflictError("This request has no key to collect.")
    await require_team_terms(user, request.tenant_id, request.given_access)
    row, key = await _new_key(
        user, request.name, request.tenant_id, request.given_access, request.given_days
    )
    async with get_relational_engine().get_async_session() as session:
        await change_state(session, request_id, ("approved",), own_key, state="closed")
        await _save_key(session, user, row)
        await session.commit()
    return key


async def close_request(request_id: UUID, user: User) -> None:
    """Take back what waits, or put away what was answered.

    Raises:
        EntityNotFoundError: If the person has no such request.
        RequestConflictError: If it is closed already.
    """
    async with get_relational_engine().get_async_session() as session:
        request = await change_state(
            session,
            request_id,
            ("waiting", "approved", "rejected"),
            ConnectionRequest.user_id == user.id,
            state="closed",
        )
        note_call(target=request.name)
        if request.decided_at is None:
            await record_connection(
                session, "connection_withdrawn", user, user, request.tenant_id, request.name
            )
        await session.commit()


async def decide_request(
    request_id: UUID,
    requester: User,
    *,
    given: tuple[str, int | None] | None,
    reason: str | None = None,
) -> None:
    """Approve with an access and a number of days, or reject with None.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
        EntityNotFoundError: If there is no such request.
        RequestConflictError: If it was decided or withdrawn already.
        TooWideError: If more is given than was asked for.
    """
    await require_administrator(requester)
    async with get_relational_engine().get_async_session() as session:
        request = await change_state(
            session,
            request_id,
            ("waiting",),
            state="approved" if given else "rejected",
            decided_at=datetime.now(timezone.utc),
            reason=reason,
            given_access=given[0] if given else None,
            given_days=given[1] if given else None,
        )
        # The change above is undone with the session.
        if given and not is_within(*given, request.access, request.days):
            raise TooWideError()
        user = await session.get(User, request.user_id)
        note_call(target=user.email)
        await record_connection(
            session,
            "connection_approved" if given else "connection_rejected",
            user,
            requester,
            request.tenant_id,
            request.name,
            given[0] if given else None,
            request_id=request.id,
            names={"tool": request.name, "reason": reason},
        )
        await session.commit()


async def get_approved_tool(
    user: User, tool: str, returns_to: str | None
) -> ConnectionRequest | None:
    """What was approved for the tool that asks again, the oldest first."""
    async with get_relational_engine().get_async_session() as session:
        return await session.scalar(
            select(ConnectionRequest)
            .where(
                ConnectionRequest.user_id == user.id,
                ConnectionRequest.method == "browser",
                ConnectionRequest.state == "approved",
                ConnectionRequest.name == tool,
                ConnectionRequest.returns_to.is_not_distinct_from(returns_to),
            )
            .order_by(ConnectionRequest.created_at)
            .limit(1)
        )
