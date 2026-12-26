"""The history of requests and decisions. There is no way to change or remove a row."""

from typing import Any, Literal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.models import AccessEvent, Tenant, User
from cognee.modules.users.system_accounts.kind import shown_name

Action = Literal[
    "account_requested",
    "account_added",
    "account_approved",
    "account_rejected",
    "account_blocked",
    "administrator_named",
    "administrator_removed",
    "team_requested",
    "team_accepted",
    "team_rejected",
    "team_withdrawn",
    "team_requests_opened",
    "team_requests_closed",
    "member_added",
    "member_removed",
    "dataset_shared",
    "member_access_changed",
    "member_mcp_scope_changed",
    "access_requested",
    "access_accepted",
    "access_rejected",
    "access_withdrawn",
    "dataset_requested",
    "dataset_accepted",
    "dataset_rejected",
    "dataset_withdrawn",
    "system_account_created",
    "system_account_deleted",
    "api_access_on",
    "api_access_off",
    "own_keys_on",
    "own_keys_off",
    "key_issued",
    "key_revoked",
    "connection_requested",
    "connection_approved",
    "connection_rejected",
    "connection_withdrawn",
    "connection_made",
    "connection_ended",
]


def record_event(
    session: AsyncSession,
    action: Action,
    *,
    user: User | None = None,
    actor: User | None = None,
    team: Tenant | None = None,
    access: str | None = None,
    reason: str | None = None,
    request_id: UUID | None = None,
    names: dict[str, Any] | None = None,
) -> None:
    """Add a row in the caller's transaction, so that it exists exactly when the change does.

    ``actor`` is None for what the server does by itself. Whoever is to hear of it is told
    (``cognee/modules/notifications``); ``request_id`` and ``names`` are for that only.
    """
    from cognee.modules.notifications.events import add_notice
    from cognee.modules.users.team_access import via_mcp

    via = "server" if actor is None else "mcp" if via_mcp.get() else "api"
    session.add(
        AccessEvent(
            action=action,
            user_id=user.id if user else None,
            user_email=shown_name(user) if user else None,
            actor_id=actor.id if actor else None,
            actor_email=shown_name(actor) if actor else None,
            tenant_id=team.id if team else None,
            team_name=team.name if team else None,
            access=access,
            reason=reason,
            via=via,
        )
    )
    add_notice(
        session,
        action,
        user=user,
        actor=actor,
        team=team,
        access=access,
        reason=reason,
        request_id=request_id,
        names=names,
    )


async def _read(condition, limit: int, offset: int) -> dict[str, Any]:
    async with get_relational_engine().get_async_session() as session:
        total = await session.scalar(select(func.count()).select_from(AccessEvent).where(condition))
        events = (
            await session.scalars(
                select(AccessEvent)
                .where(condition)
                .order_by(AccessEvent.id.desc())
                .limit(limit)
                .offset(offset)
            )
        ).all()
    return {
        "total": total,
        "events": [
            {
                "id": event.id,
                "created_at": event.created_at,
                "action": event.action,
                "user_email": event.user_email,
                "actor_email": event.actor_email,
                "team": event.team_name,
                "access": event.access,
                "reason": event.reason,
                "via": event.via,
            }
            for event in events
        ],
    }


async def get_history(requester: User, limit: int, offset: int) -> dict[str, Any]:
    """Everything, newest first, for a server administrator."""
    from .administrators import require_administrator

    await require_administrator(requester)
    return await _read(AccessEvent.id.is_not(None), limit, offset)


async def get_team_history(
    tenant_id: UUID, requester: User, limit: int, offset: int
) -> dict[str, Any]:
    """The rows of one team, for its owner and admins. Decisions about accounts are not among them."""
    from cognee.modules.users.permissions.methods import has_user_management_permission

    await has_user_management_permission(requester.id, tenant_id)
    return await _read(AccessEvent.tenant_id == tenant_id, limit, offset)
