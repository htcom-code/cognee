"""What members ask their team for, a higher level or a dataset, and the answers."""

from datetime import datetime, timezone
from typing import Any, Literal
from uuid import UUID

from fastapi import status
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from cognee.exceptions import CogneeValidationError
from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.call_log.current_call import note_call
from cognee.modules.users.approval.config import account_approval_enabled
from cognee.modules.users.approval.errors import RequestConflictError
from cognee.modules.users.approval.history import record_event
from cognee.modules.users.models import ACL, AccessRequest, Permission, Tenant, User
from cognee.modules.users.permissions.methods import has_user_management_permission
from cognee.modules.users.permissions.methods.set_grants import set_grants
from cognee.modules.users.team_access.set_member_access import prepare_member_access

from .get_team_members import get_team_members
from .get_users_in_tenant import list_members
from .new_members import DatasetNotShareableError, get_datasets_to_share

Kind = Literal["access", "dataset"]
Access = Literal["read", "write", "admin", "delete"]

# Each one includes those before it.
_LEVELS = ("read", "write", "admin")
_PERMISSIONS = ("read", "write", "delete")


def _refuse(message: str) -> CogneeValidationError:
    return CogneeValidationError(
        message=message,
        name="InvalidAccessRequestError",
        status_code=status.HTTP_400_BAD_REQUEST,
    )


def _describe(request: AccessRequest) -> dict[str, Any]:
    return {
        "id": str(request.id),
        "kind": request.kind,
        "access": request.access,
        "about": request.about,
        "message": request.message,
        "created_at": request.created_at,
    }


def _describe_answer(request: AccessRequest) -> dict[str, Any]:
    given = None
    if request.state == "accepted":
        given = {"access": request.given_access, "dataset": None}
        if request.kind == "dataset":
            given["dataset"] = {
                "id": str(request.given_dataset_id),
                "name": request.given_dataset_name,
            }
    return {
        "state": request.state,
        "decided_at": request.decided_at,
        "reason": request.reason,
        "given": given,
    }


async def _record(
    session: AsyncSession, request: AccessRequest, step: str, actor: User, **details
) -> None:
    person = await session.get(User, request.user_id)
    dataset = request.given_dataset_name
    record_event(
        session,
        f"{request.kind}_{step}",  # type: ignore[arg-type]
        user=person,
        actor=actor,
        team=await session.get(Tenant, request.tenant_id),
        request_id=request.id,
        names={"about": request.about, "dataset": dataset},
        details={"subject": dataset, "to": person.email} if dataset else None,
        **details,
    )


async def get_own_access(tenant_id: UUID, user: User) -> dict[str, Any]:
    """What the person may do in the team, whom to ask for more, and what they asked for.

    The newest request first. An answered one stays until the person puts it away.

    Raises:
        PermissionDeniedError: If the user is not in the team, or is no person.
    """
    team = await get_team_members(tenant_id, user)
    async with get_relational_engine().get_async_session() as session:
        requests = await session.scalars(
            select(AccessRequest)
            .where(
                AccessRequest.user_id == user.id,
                AccessRequest.tenant_id == tenant_id,
                AccessRequest.state != "withdrawn",
                AccessRequest.closed_at.is_(None),
            )
            .order_by(AccessRequest.created_at.desc(), AccessRequest.id)
        )
        own = [_describe(request) | _describe_answer(request) for request in requests]
    return {
        "team": team["team"],
        "access": next(member["access"] for member in team["members"] if member["is_you"]),
        "ask": [
            {"email": member["name"], "is_owner": member["is_owner"]}
            for member in team["members"]
            if member["access"] == "admin"
        ],
        "requests": own,
    }


async def request_access(
    tenant_id: UUID,
    user: User,
    *,
    kind: Kind,
    access: Access,
    about: str | None = None,
    message: str | None = None,
) -> None:
    """Ask the owner and admins of the team for a higher level, or for a dataset.

    Raises:
        PermissionDeniedError: If the user is not in the team, or is no person.
        CogneeValidationError: If the level is not above the one they have, or a dataset is
            asked for without saying which.
        RequestConflictError: If they wait for an answer about their level already.
    """
    note_call(tenant_id=tenant_id)
    current = (await get_own_access(tenant_id, user))["access"]
    if kind == "access":
        if access not in _LEVELS or _LEVELS.index(access) <= _LEVELS.index(current):
            raise _refuse("Ask for a level above the one you have.")
        if about is not None:
            raise _refuse("A request for a level is about no dataset.")
    elif access not in ("read", "write") or not (about or "").strip():
        raise _refuse("Say which dataset you need, and whether to read or to write.")

    async with get_relational_engine().get_async_session() as session:
        request = AccessRequest(
            user_id=user.id,
            tenant_id=tenant_id,
            kind=kind,
            access=access,
            about=about,
            message=message,
        )
        session.add(request)
        try:
            await session.flush()
        except IntegrityError as error:
            raise RequestConflictError("You have asked for a higher level already.") from error
        await _record(session, request, "requested", user, access=access, reason=message)
        await session.commit()


async def _settle(session: AsyncSession, condition, **values) -> AccessRequest:
    """Close an open request. Of two decisions at once the database lets one through."""
    settled = await session.execute(
        update(AccessRequest)
        .where(condition, AccessRequest.state == "waiting")
        .values(decided_at=datetime.now(timezone.utc), **values)
        .execution_options(synchronize_session=False)
    )
    request = await session.scalar(select(AccessRequest).where(condition))
    if request is None:
        raise EntityNotFoundError(message="There is no such request.")
    if settled.rowcount == 0:
        raise RequestConflictError("This request was decided or withdrawn already.")
    return request


def _own(tenant_id: UUID, request_id: UUID, user: User):
    return (
        (AccessRequest.id == request_id)
        & (AccessRequest.tenant_id == tenant_id)
        & (AccessRequest.user_id == user.id)
    )


async def withdraw_access_request(tenant_id: UUID, request_id: UUID, user: User) -> None:
    """Raises EntityNotFoundError, or RequestConflictError when it was decided already."""
    note_call(tenant_id=tenant_id)
    async with get_relational_engine().get_async_session() as session:
        request = await _settle(session, _own(tenant_id, request_id, user), state="withdrawn")
        await _record(session, request, "withdrawn", user)
        await session.commit()


async def close_access_request(tenant_id: UUID, request_id: UUID, user: User) -> None:
    """Put an answer away that the person has read.

    Raises:
        EntityNotFoundError: If the person has no such request.
        RequestConflictError: If it was not answered yet.
    """
    async with get_relational_engine().get_async_session() as session:
        request = await session.scalar(
            select(AccessRequest).where(_own(tenant_id, request_id, user))
        )
        if request is None:
            raise EntityNotFoundError(message="There is no such request.")
        if request.state == "waiting":
            raise RequestConflictError("This request was not answered yet.")
        request.closed_at = datetime.now(timezone.utc)
        await session.commit()


async def count_access_requests(tenant_id: UUID) -> int:
    async with get_relational_engine().get_async_session() as session:
        return await session.scalar(
            select(func.count())
            .select_from(AccessRequest)
            .where(AccessRequest.tenant_id == tenant_id, AccessRequest.state == "waiting")
        )


async def list_access_requests(tenant_id: UUID, requester: User) -> dict[str, Any]:
    """The open requests of the members, the oldest first, and the datasets to give.

    Raises:
        PermissionDeniedError: If the requester does not manage the team.
    """
    await has_user_management_permission(requester.id, tenant_id)
    levels = {member["id"]: member["access"] for member in await list_members(tenant_id)}
    datasets = await get_datasets_to_share(tenant_id, requester)
    async with get_relational_engine().get_async_session() as session:
        rows = await session.execute(
            select(AccessRequest, User.email)
            .join(User, User.id == AccessRequest.user_id)
            .where(AccessRequest.tenant_id == tenant_id, AccessRequest.state == "waiting")
            .order_by(AccessRequest.created_at, User.email)
        )
        requests = [
            _describe(request)
            | {"email": email, "current_access": levels.get(str(request.user_id))}
            for request, email in rows
        ]
    return {
        "requests": requests,
        "datasets": [
            {"id": str(dataset.id), "name": dataset.name}
            for dataset in sorted(datasets.values(), key=lambda one: (one.name, str(one.id)))
        ],
    }


async def _get_open_request(tenant_id: UUID, request_id: UUID) -> AccessRequest:
    async with get_relational_engine().get_async_session() as session:
        request = await session.get(AccessRequest, request_id)
    if request is None or request.tenant_id != tenant_id:
        raise EntityNotFoundError(message="The team has no such request.")
    if request.state != "waiting":
        raise RequestConflictError("This request was decided or withdrawn already.")
    return request


async def _prepare_level(tenant_id: UUID, user_id: UUID, access: str, requester: User):
    """What gives the level in a transaction, or None when the person has it by now."""
    if access not in _LEVELS:
        raise _refuse('A level is "read", "write" or "admin".')
    levels = {member["id"]: member["access"] for member in await list_members(tenant_id)}
    current = levels[str(user_id)]
    if _LEVELS.index(access) < _LEVELS.index(current):
        raise _refuse("This is less than the person has. Reject the request instead.")
    if access == current:
        return None
    return await prepare_member_access(tenant_id, user_id, requester.id, {"access": access})


async def _add_permissions(
    session: AsyncSession, dataset_id: UUID, user_id: UUID, access: str
) -> None:
    """Give what ``access`` includes. What the person has already stays."""
    held = await session.scalars(
        select(Permission.name)
        .join(ACL, ACL.permission_id == Permission.id)
        .where(ACL.dataset_id == dataset_id, ACL.principal_id == user_id)
    )
    given = _PERMISSIONS[: _PERMISSIONS.index(access) + 1]
    await set_grants(session, dataset_id, {user_id: frozenset(held) | frozenset(given)})


async def accept_access_request(
    tenant_id: UUID,
    request_id: UUID,
    requester: User,
    *,
    access: Access,
    dataset_id: UUID | None = None,
    reason: str | None = None,
) -> None:
    """Give the person what they asked for, or less, and answer the request: both or neither.

    Raises:
        PermissionDeniedError: If the requester does not manage the team, or makes an admin
            without owning it.
        EntityNotFoundError: If the team has no such request.
        RequestConflictError: If it was decided or withdrawn already.
        CogneeValidationError: If what is given does not fit the request.
        DatasetNotShareableError: If the dataset is gone or the requester may not share it.
    """
    note_call(tenant_id=tenant_id, dataset_ids=[dataset_id] if dataset_id else [])
    await has_user_management_permission(requester.id, tenant_id)
    request = await _get_open_request(tenant_id, request_id)
    if (request.kind == "dataset") != (dataset_id is not None):
        raise _refuse("Name a dataset for a request about one, and for no other.")

    # Asked before the transaction: the answers need sessions of their own.
    dataset, give_level = None, None
    if request.kind == "dataset":
        if access not in _PERMISSIONS:
            raise _refuse('What to do with a dataset is "read", "write" or "delete".')
        dataset = (await get_datasets_to_share(tenant_id, requester)).get(dataset_id)
        if dataset is None:
            raise DatasetNotShareableError()
    else:
        give_level = await _prepare_level(tenant_id, request.user_id, access, requester)

    async with get_relational_engine().get_async_session() as session:
        settled = await _settle(
            session,
            AccessRequest.id == request_id,
            state="accepted",
            reason=reason,
            given_access=access,
            given_dataset_id=dataset.id if dataset else None,
            given_dataset_name=dataset.name if dataset else None,
        )
        if dataset is not None:
            await _add_permissions(session, dataset.id, settled.user_id, access)
        elif give_level is not None:
            await give_level(session)
        note_call(target=(await session.get(User, settled.user_id)).email)
        await _record(session, settled, "accepted", requester, access=access, reason=reason)
        await session.commit()


async def reject_access_request(
    tenant_id: UUID, request_id: UUID, requester: User, *, reason: str | None = None
) -> None:
    """Raises as ``accept_access_request`` does. The person can ask again."""
    note_call(tenant_id=tenant_id)
    await has_user_management_permission(requester.id, tenant_id)
    condition = (AccessRequest.id == request_id) & (AccessRequest.tenant_id == tenant_id)
    async with get_relational_engine().get_async_session() as session:
        settled = await _settle(session, condition, state="rejected", reason=reason)
        note_call(target=(await session.get(User, settled.user_id)).email)
        await _record(session, settled, "rejected", requester, reason=reason)
        await session.commit()
