"""Requests for a service that is not switched on, from people who may not do it."""

from collections.abc import Iterable
from datetime import datetime, timezone
from uuid import UUID, uuid4

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.integrations.source_apps import get_service, list_services
from cognee.modules.users.approval.administrators import require_administrator
from cognee.modules.users.approval.errors import RequestConflictError
from cognee.modules.users.approval.history import Action, record_event
from cognee.modules.users.models import SourceRequest, User


def _record(
    session: AsyncSession,
    action: Action,
    request: SourceRequest,
    user: User,
    actor: User,
    said: str | None = None,
) -> None:
    """``said`` is the message of who asks, or the reason of who answers."""
    name = list_services()[request.service].display_name
    record_event(
        session,
        action,
        user=user,
        actor=actor,
        reason=said,
        request_id=request.id,
        names={"tool": name},
        details={"subject": name},
    )


async def _close(
    session: AsyncSession, condition, states: tuple[str, ...], **values
) -> list[SourceRequest]:
    """Of two changes at once the database lets one through."""
    return list(
        await session.scalars(
            update(SourceRequest)
            .where(condition, SourceRequest.state.in_(states))
            .values(**values)
            .returning(SourceRequest)
        )
    )


async def list_own_requests(user: User) -> dict[str, SourceRequest]:
    """What waits or was rejected, by service."""
    async with get_relational_engine().get_async_session() as session:
        rows = await session.scalars(
            select(SourceRequest).where(
                SourceRequest.user_id == user.id, SourceRequest.state.in_(("waiting", "rejected"))
            )
        )
        return {row.service: row for row in rows}


async def list_waiting_requests() -> list[tuple[SourceRequest, str]]:
    """Those of everybody with the address of who asks, the oldest first."""
    async with get_relational_engine().get_async_session() as session:
        rows = await session.execute(
            select(SourceRequest, User.email)
            .join(User, User.id == SourceRequest.user_id)
            .where(SourceRequest.state == "waiting")
            .order_by(SourceRequest.created_at, SourceRequest.id)
        )
        return list(rows.tuples())


async def ask_for_service(service: str, message: str | None, user: User) -> None:
    """Ask the administrators to switch a service on. It replaces a request that was rejected.

    Raises:
        EntityNotFoundError: If there is no such service.
        ServiceHiddenError: If an administrator has hidden it.
        RequestConflictError: If it is on already, or the person waits for it.
    """
    from cognee.modules.integrations.hidden_services import ServiceHiddenError, is_hidden

    if is_hidden(service):
        raise ServiceHiddenError()
    if get_service(service).is_ready():
        raise RequestConflictError("This service is on already.")
    message = (message or "").strip() or None
    async with get_relational_engine().get_async_session() as session:
        own = (SourceRequest.user_id == user.id) & (SourceRequest.service == service)
        await _close(session, own, ("rejected",), state="closed")
        request = SourceRequest(id=uuid4(), user_id=user.id, service=service, message=message)
        session.add(request)
        try:
            await session.flush()
        except IntegrityError:
            raise RequestConflictError("You have asked for this service already.") from None
        _record(session, "source_requested", request, user, user, message)
        await session.commit()


async def forget_request(request_id: UUID, user: User) -> None:
    """Take back what waits, or put away what was rejected. Nothing happens if it is gone."""
    own = (SourceRequest.id == request_id) & (SourceRequest.user_id == user.id)
    async with get_relational_engine().get_async_session() as session:
        await _close(session, own, ("rejected",), state="closed")
        for request in await _close(session, own, ("waiting",), state="closed"):
            _record(session, "source_withdrawn", request, user, user)
        await session.commit()


async def reject_request(request_id: UUID, reason: str | None, requester: User) -> None:
    """Nothing happens if it was answered or withdrawn already.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
    """
    await require_administrator(requester)
    reason = (reason or "").strip() or None
    async with get_relational_engine().get_async_session() as session:
        rejected = await _close(
            session,
            SourceRequest.id == request_id,
            ("waiting",),
            state="rejected",
            decided_at=datetime.now(timezone.utc),
            reason=reason,
        )
        for request in rejected:
            user = await session.get_one(User, request.user_id)
            _record(session, "source_rejected", request, user, requester, reason)
        await session.commit()


async def accept_requests(services: Iterable[str], requester: User) -> None:
    """Answer everybody who asked for services that are on now. The caller checks who may."""
    of_services = SourceRequest.service.in_(list(services))
    async with get_relational_engine().get_async_session() as session:
        await _close(session, of_services, ("rejected",), state="closed")
        accepted = await _close(
            session,
            of_services,
            ("waiting",),
            state="accepted",
            decided_at=datetime.now(timezone.utc),
        )
        for request in accepted:
            user = await session.get_one(User, request.user_id)
            _record(session, "source_accepted", request, user, requester)
        await session.commit()
