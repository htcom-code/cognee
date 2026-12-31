"""Requests that are decided by an answer in a ticket, and tickets of decided requests."""

import hashlib
import html
import re
from dataclasses import dataclass
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import set_committed_value

from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.approval.access import WAITING
from cognee.modules.users.approval.errors import RequestConflictError
from cognee.modules.users.exceptions import PermissionDeniedError
from cognee.modules.users.methods import get_user
from cognee.modules.users.models import (
    AccessRequest,
    ConnectionRequest,
    SourceRequest,
    SourceWish,
    TeamJoinRequest,
    User,
)
from cognee.modules.users.system_accounts.kind import account_kind

from .models import Notice
from .texts import say
from .tools import ReadCall, get_rows

_REQUESTS: dict[str, Any] = {
    "joinRequest": TeamJoinRequest,
    "levelRequest": AccessRequest,
    "datasetRequest": AccessRequest,
    "connectionRequest": ConnectionRequest,
    "sourceRequest": SourceRequest,
}
_TAG = re.compile(r"<[^>]*>")
# The whole answer has to be the decision: "approve later" is none.
_ANSWER = re.compile(
    r"(?P<word>approve|승인|refuse|거절)\s*(?:[:：]\s*(?P<rest>.+?))?\s*[.!]?",
    re.IGNORECASE | re.DOTALL,
)


@dataclass(frozen=True)
class Decision:
    approves: bool
    # The dataset for an approval, the reason for a refusal.
    rest: str | None


def read_decision(text: str) -> Decision | None:
    """None when it is not one of the words that decide."""
    found = _ANSWER.fullmatch(html.unescape(_TAG.sub(" ", text)).strip())
    if found is None:
        return None
    return Decision(found["word"].lower() in ("approve", "승인"), found["rest"])


def _plain(text: str) -> str:
    return " ".join(html.unescape(_TAG.sub(" ", text)).split())


def find_new_answers(
    answer: Any, read: ReadCall, seen: list[str], own_texts: list[str]
) -> list[tuple[str, str, str]]:
    """The address, the text and the fingerprint of each answer that was not dealt with.

    What cognee wrote into the ticket is read back with the rest, and is no answer.
    """
    known, own = set(seen), [_plain(text) for text in own_texts if text]
    found = []
    for email, text in get_rows(answer, read.email_at, read.text_at):
        if not email or not text:
            continue
        plain = _plain(text)
        fingerprint = hashlib.sha256(f"{email}\n{plain}".encode()).hexdigest()[:32]
        if fingerprint in known or any(one in plain for one in own):
            continue
        known.add(fingerprint)
        found.append((email.strip().lower(), text, fingerprint))
    return found


async def _get_request(session: AsyncSession, notice: Notice) -> Any | None:
    request = await session.get(_REQUESTS[notice.event], notice.request_id)
    if request is None and notice.event == "sourceRequest":
        # The same notice tells of a service that cognee does not know yet.
        return await session.get(SourceWish, notice.request_id)
    return request


async def is_waiting(notice: Notice) -> bool:
    """Whether the request of a notice for the people who decide is still open."""
    async with get_relational_engine().get_async_session() as session:
        if notice.event == "signUp":
            user = await session.get(User, notice.request_id)
            return user is not None and user.account_status == WAITING
        request = await _get_request(session, notice)
        return request is not None and request.state == "waiting"


async def describe_outcome(notice: Notice, language: str) -> str:
    """Who decided the request and how, for its ticket."""
    async with get_relational_engine().get_async_session() as session:
        if notice.event != "signUp":
            request = await _get_request(session, notice)
            # A request for a connection has one state for both, and an answer has a date.
            withdrawn = request is not None and (
                request.state == "withdrawn"
                or (request.state == "closed" and request.decided_at is None)
            )
            if withdrawn:
                return say(language, "ticket.withdrawn", email=notice.details["person"])
        answer = await session.scalar(
            select(Notice)
            .where(
                Notice.request_id == notice.request_id,
                Notice.event.in_(("requestAnswered", "accountApproved", "accountRefused")),
                Notice.created_at >= notice.created_at,
            )
            .order_by(Notice.created_at)
            .limit(1)
        )
    if answer is None or answer.details["actor"] is None:
        return say(language, "ticket.already")
    return say(
        language,
        "ticket.refused" if answer.details["refused"] else "ticket.approved",
        email=answer.details["actor"],
        reason=answer.details.get("reason"),
    )


Outcome = Literal["decided", "notCounted", "notUnderstood", "already"]


async def decide(notice: Notice, email: str, text: str) -> Outcome:
    """Do what an answer says, as the person whose address it has, and with their rights only."""
    async with get_relational_engine().get_async_session() as session:
        person_id = await session.scalar(select(User.id).where(func.lower(User.email) == email))
    # Read as for a request, with the teams.
    person = await get_user(person_id) if person_id else None
    if person is None or account_kind(person) != "person" or not person.is_active:
        return "notCounted"
    if notice.tenant_id is not None:
        # For this answer only: what they can share is asked for in the team they work in.
        set_committed_value(person, "tenant_id", notice.tenant_id)
    try:
        if not await _may_decide(notice, person):
            return "notCounted"
        decision = read_decision(text)
        if decision is None:
            return "notUnderstood"
        return "decided" if await _apply(notice, person, decision) else "notUnderstood"
    except PermissionDeniedError:
        return "notCounted"
    except (RequestConflictError, EntityNotFoundError):
        return "already"


async def _may_decide(notice: Notice, person: User) -> bool:
    from cognee.modules.users.approval.administrators import is_administrator
    from cognee.modules.users.permissions.methods import may_manage_users

    if notice.event in ("signUp", "connectionRequest", "sourceRequest"):
        return is_administrator(person)
    return await may_manage_users(person.id, notice.tenant_id)


async def _apply(notice: Notice, person: User, decision: Decision) -> bool:
    """False when the answer does not fit the request."""
    if decision.approves and notice.event != "datasetRequest" and decision.rest:
        return False
    act = {
        "signUp": _decide_account,
        "joinRequest": _decide_joining,
        "levelRequest": _decide_access,
        "datasetRequest": _decide_access,
        "connectionRequest": _decide_connection,
        "sourceRequest": _decide_source,
    }[notice.event]
    return await act(notice.request_id, notice, person, decision)


async def _decide_account(user_id: UUID, _: Notice, person: User, decision: Decision) -> bool:
    from cognee.modules.users.approval.accounts import TeamPlace, approve_account, reject_account

    if not decision.approves:
        await reject_account(user_id, person, decision.rest)
        return True
    async with get_relational_engine().get_async_session() as session:
        teams = await session.scalars(
            select(TeamJoinRequest.tenant_id).where(
                TeamJoinRequest.user_id == user_id, TeamJoinRequest.state == "waiting"
            )
        )
        # The teams they named when they signed up, for reading.
        places = [TeamPlace(tenant_id=team, access="read") for team in teams]
    await approve_account(user_id, person, places=places)
    return True


async def _decide_joining(
    request_id: UUID, notice: Notice, person: User, decision: Decision
) -> bool:
    from cognee.modules.users.approval.team_requests import decide_team_request

    await decide_team_request(
        notice.tenant_id,
        request_id,
        person,
        access="read" if decision.approves else None,
        reason=None if decision.approves else decision.rest,
    )
    return True


async def _decide_access(
    request_id: UUID, notice: Notice, person: User, decision: Decision
) -> bool:
    from cognee.modules.users.tenants.methods.access_requests import (
        accept_access_request,
        reject_access_request,
    )
    from cognee.modules.users.tenants.methods.new_members import get_datasets_to_share

    team = notice.tenant_id
    if not decision.approves:
        await reject_access_request(team, request_id, person, reason=decision.rest)
    elif notice.event == "levelRequest":
        await accept_access_request(team, request_id, person, access=notice.details["access"])
    else:
        wanted = (decision.rest or "").strip().casefold()
        named = [
            dataset
            for dataset in (await get_datasets_to_share(team, person)).values()
            if dataset.name.casefold() == wanted
        ]
        if len(named) != 1:
            return False
        await accept_access_request(team, request_id, person, access="read", dataset_id=named[0].id)
    return True


async def _decide_connection(request_id: UUID, _: Notice, person: User, decision: Decision) -> bool:
    from cognee.modules.users.connections.requests import decide_request

    async with get_relational_engine().get_async_session() as session:
        request = await session.get(ConnectionRequest, request_id)
    if request is None:
        raise EntityNotFoundError(message="There is no such request.")
    given = (request.access, request.days) if decision.approves else None
    reason = None if decision.approves else decision.rest
    await decide_request(request_id, person, given=given, reason=reason)
    return True


async def _decide_source(request_id: UUID, _: Notice, person: User, decision: Decision) -> bool:
    from cognee.modules.integrations.source_requests import reject_request
    from cognee.modules.integrations.source_wishes import end_wish

    # To switch a service on takes the values of its app, which do not go into a ticket.
    if decision.approves:
        return False
    await reject_request(request_id, decision.rest, person)
    # Of the two only one is there. Who wished for a service is not answered.
    await end_wish(request_id, person)
    return True
