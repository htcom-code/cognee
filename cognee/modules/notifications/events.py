"""Which entries of the history somebody is told about."""

from typing import Any, Literal, get_args
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from cognee.modules.users.models import Tenant, User
from cognee.modules.users.system_accounts.kind import account_kind

from .models import Notice

NotifyEvent = Literal[
    # To the people who decide.
    "signUp",
    "joinRequest",
    "levelRequest",
    "datasetRequest",
    "connectionRequest",
    "sourceRequest",
    # To the person it is about.
    "accountApproved",
    "accountRefused",
    "requestAnswered",
    "addedToTeam",
    "datasetShared",
    "newConnection",
]
EVENTS: tuple[NotifyEvent, ...] = get_args(NotifyEvent)
DECIDED = frozenset(EVENTS[:6])
# What a team has a say in.
TEAM_EVENTS = frozenset(
    {
        "joinRequest",
        "levelRequest",
        "datasetRequest",
        "requestAnswered",
        "addedToTeam",
        "datasetShared",
    }
)

_EVENT_OF: dict[str, NotifyEvent] = {
    "account_requested": "signUp",
    "team_requested": "joinRequest",
    "access_requested": "levelRequest",
    "dataset_requested": "datasetRequest",
    "connection_requested": "connectionRequest",
    "source_requested": "sourceRequest",
    "account_approved": "accountApproved",
    "account_rejected": "accountRefused",
    "member_added": "addedToTeam",
    "dataset_shared": "datasetShared",
    "connection_made": "newConnection",
}
# The answers, and the text of each (``mails.answers``).
_ANSWER_OF = {
    "team_accepted": "joined",
    "team_rejected": "joinRefused",
    "access_accepted": "level",
    "access_rejected": "levelRefused",
    "dataset_accepted": "dataset",
    "dataset_rejected": "datasetRefused",
    "connection_approved": "connection",
    "connection_rejected": "connectionRefused",
    "source_accepted": "source",
    "source_rejected": "sourceRefused",
}
_REFUSALS = frozenset({"account_rejected", *(one for one in _ANSWER_OF if "rejected" in one)})


def _is_told_already(session: AsyncSession, action: str, user: User) -> bool:
    """One change can be several entries, and the person hears of it once.

    An approval tells the teams it came with, and a new member sees the datasets they got.
    """
    approved = session.info.setdefault("approved_here", set())
    added = session.info.setdefault("added_here", set())
    if action == "account_approved":
        approved.add(user.id)
    elif action == "member_added":
        added.add(user.id)
        return user.id in approved
    return action == "dataset_shared" and user.id in approved | added


def add_notice(
    session: AsyncSession,
    action: str,
    *,
    user: User | None,
    actor: User | None,
    team: Tenant | None,
    access: str | None,
    reason: str | None,
    request_id: UUID | None,
    names: dict[str, Any] | None,
) -> None:
    """Remember in the caller's transaction that somebody is to be told, if anybody is.

    ``names`` holds what the history does not: "dataset", "about" or "tool".
    """
    event = "requestAnswered" if action in _ANSWER_OF else _EVENT_OF.get(action)
    if event is None or user is None or account_kind(user) != "person":
        return
    if _is_told_already(session, action, user):
        return
    if action in ("member_added", "dataset_shared") and actor is not None and actor.id == user.id:
        return
    # An API key is made by the person in the web UI, who then sees it.
    if action == "connection_made" and not (names or {}).get("tool"):
        return
    # A team hears of a request once the account is approved (``worker.py``).
    if action == "team_requested" and user.account_status is not None:
        return
    # Administrators of the server decide about connections, so their settings count.
    of_team = team is not None and event in TEAM_EVENTS and not action.startswith("connection_")
    session.add(
        Notice(
            event=event,
            user_id=user.id,
            tenant_id=team.id if of_team else None,
            request_id=user.id if action.startswith("account_") else request_id,
            details={
                "person": user.email,
                "actor": actor.email if actor else None,
                "team": team.name if team else None,
                "access": access,
                "message" if event in DECIDED else "reason": reason,
                "answer": _ANSWER_OF.get(action),
                "refused": action in _REFUSALS,
                **(names or {}),
            },
        )
    )
