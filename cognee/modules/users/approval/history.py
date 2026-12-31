"""The audit record. There is no way to change or remove a row, and no secret is in one."""

from typing import Any, Literal, get_args
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.models import AccessEvent, Tenant, User
from cognee.modules.users.server_settings import SettingEvent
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
    "source_requested",
    "source_accepted",
    "source_rejected",
    "source_withdrawn",
    "share_changed",
    "share_ended",
    "signed_in",
    "sign_in_failed",
    "password_changed",
    "password_reset",
    "login_changed",
    "mail_changed",
    "contact_changed",
    "notifications_changed",
    "keeping_changed",
    "connection_method_changed",
    "settings_changed",
    "team_settings_changed",
    "backup_started",
    "backup_settings_changed",
    "source_app_changed",
    "source_app_stopped",
    "source_hidden",
    "source_shown",
    "mcp_source_added",
    "mcp_source_changed",
    "mcp_source_turned_on",
    "mcp_source_turned_off",
    "mcp_source_removed",
    "mcp_source_connected",
    "mcp_source_disconnected",
    "write_approved",
    "write_rejected",
    "write_done",
]
Kind = Literal["account", "team", "share", "key", "connection", "signIn", "setting"]
_SETTINGS = frozenset(
    {
        "login_changed",
        "mail_changed",
        "contact_changed",
        "notifications_changed",
        "keeping_changed",
        "connection_method_changed",
        "settings_changed",
        "team_settings_changed",
        "backup_started",
        "backup_settings_changed",
        "source_app_changed",
        "source_app_stopped",
        "source_hidden",
        "source_shown",
        "mcp_source_added",
        "mcp_source_changed",
        "mcp_source_turned_on",
        "mcp_source_turned_off",
        "mcp_source_removed",
    }
)
_KIND_OF_PREFIX: dict[str, Kind] = {
    "team": "team",
    "member": "team",
    "access": "team",
    "dataset": "share",
    "share": "share",
    "key": "key",
    "connection": "connection",
    "source": "connection",
    "mcp": "connection",
    "write": "connection",
    "signed": "signIn",
    "sign": "signIn",
}


def get_kind(action: str) -> Kind:
    if action in _SETTINGS:
        return "setting"
    return _KIND_OF_PREFIX.get(action.partition("_")[0], "account")


def _list_actions(*kinds: Kind) -> list[str]:
    return [action for action in get_args(Action) if get_kind(action) in kinds]


def _get_via(actor: User | None) -> str:
    from cognee.modules.call_log.current_call import request_source
    from cognee.modules.users.team_access import via_mcp

    source = request_source.get()
    # An answer in a ticket is read by the server: there is no request.
    if actor is None or source is None:
        return "server"
    if via_mcp.get():
        return "mcp"
    # Not a tool, whatever the client says of itself.
    return "api" if source == "mcp" else source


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
    details: dict[str, Any] | None = None,
) -> None:
    """Add a row in the caller's transaction, so that it exists exactly when the change does.

    ``actor`` is None for what the server does by itself. Whoever is to hear of it is told
    (``cognee/modules/notifications``); ``request_id`` and ``names`` are for that only.
    ``details`` is what else the row says, "subject" for what no other column names.
    """
    from cognee.modules.notifications.events import add_notice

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
            via=_get_via(actor),
            details=details or {},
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


# Not values to show. Of a secret only that it was changed.
_LEFT_OUT = frozenset({"changed_by", "changed_at"})
_SECRETS = frozenset(
    {"password", "secret", "credential", "api_key", "private_key", "signing_secret"}
)


def _flatten(value: Any, names: dict[str, str], name: str = "") -> dict[str, str | None]:
    if isinstance(value, dict):
        flat = {}
        for key, part in value.items():
            if key in _SECRETS:
                # A whole one, though what is stored of it has parts (secret_box.lock).
                flat[f"{name}.{key}" if name else str(key)] = None if part is None else str(part)
            elif key not in _LEFT_OUT:
                flat |= _flatten(part, names, f"{name}.{key}" if name else str(key))
        return flat
    if isinstance(value, list):
        return {name: ", ".join(names.get(str(one), str(one)) for one in value)}
    if value is None:
        return {name: None}
    if isinstance(value, bool):
        return {name: "on" if value else "off"}
    return {name: str(value)}


def record_setting(
    session: AsyncSession,
    event: SettingEvent,
    before: dict[str, Any],
    after: dict[str, Any],
    team: Tenant | None = None,
) -> None:
    """Add a row that says what is different, and none if nothing is."""
    old, new = _flatten(before, event.names), _flatten(after, event.names)
    changed = [
        name
        for name in old | new
        if (name in old) != (name in new) or old.get(name) != new.get(name)
    ]
    if not changed:
        return
    shown = [name for name in changed if name.rpartition(".")[2] not in _SECRETS]
    details: dict[str, Any] = {"subject": event.subject} if event.subject else {}
    if shown:
        details["changes"] = [
            {"name": name, "before": old.get(name), "after": new.get(name)} for name in shown
        ]
    if len(shown) < len(changed):
        details["secret"] = "changed"
    record_event(session, event.action, actor=event.actor, team=team, details=details)


async def record_team_setting(
    tenant_id: UUID, event: SettingEvent, before: dict[str, Any], after: dict[str, Any]
) -> None:
    async with get_relational_engine().get_async_session() as session:
        team = await session.get_one(Tenant, tenant_id)
        record_setting(session, event, before, after, team)
        await session.commit()


def _find(condition, account: str = ""):
    if account:
        looked_for = account.lower()
        condition = condition & or_(
            func.lower(AccessEvent.user_email).contains(looked_for, autoescape=True),
            func.lower(AccessEvent.actor_email).contains(looked_for, autoescape=True),
        )
    return select(AccessEvent).where(condition).order_by(AccessEvent.id.desc())


async def _read(condition, limit: int, offset: int) -> dict[str, Any]:
    async with get_relational_engine().get_async_session() as session:
        total = await session.scalar(select(func.count()).select_from(AccessEvent).where(condition))
        events = (await session.scalars(_find(condition).limit(limit).offset(offset))).all()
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
    """Decisions about accounts and teams, newest first, for a server administrator."""
    from .administrators import require_administrator

    await require_administrator(requester)
    return await _read(AccessEvent.action.in_(_list_actions("account", "team")), limit, offset)


async def get_team_history(
    tenant_id: UUID, requester: User, limit: int, offset: int
) -> dict[str, Any]:
    """The rows of one team, for its owner and admins. Decisions about accounts are not among them."""
    from cognee.modules.users.permissions.methods import has_user_management_permission

    await has_user_management_permission(requester.id, tenant_id)
    return await _read(AccessEvent.tenant_id == tenant_id, limit, offset)


def _describe(event: AccessEvent) -> dict[str, Any]:
    kind, details = get_kind(event.action), dict(event.details or {})
    action, about, reason = event.action, event.user_email, event.reason
    subject = details.pop("subject", None) or about
    changes = details.pop("changes", None)
    if action == "dataset_shared":
        action = "share_changed" if "before" in details else "share_given"
    if action.startswith("share_"):
        # The reason of such a row is the name of the dataset.
        subject, reason = reason, None
        details.setdefault("to", about)
    elif action in ("source_accepted", "source_rejected"):
        details["to"] = about
    elif kind in ("connection", "key") and reason and not action.startswith("source_"):
        # That of the tool or the key.
        subject, reason = reason, None
        details["of"] = about
    if event.access and "after" not in details:
        details["level"] = event.access
    if reason:
        details["reason"] = reason
    return {
        "id": event.id,
        "at": event.created_at,
        "kind": kind,
        "action": action,
        "actor": event.actor_email,
        # The web UI was not told from the API then, so nothing is said of it.
        "via": "web" if event.details is None and event.via == "api" else event.via,
        "subject": subject or event.team_name,
        "team": event.team_name,
        "details": {name: value for name, value in details.items() if value},
        "changes": changes,
    }


async def get_audit_record(
    requester: User,
    *,
    tenant_id: UUID | None,
    kind: Kind | None,
    account: str,
    after: int | None,
    limit: int,
) -> dict[str, Any]:
    """The newest first: all of it for a server administrator, one team's for its managers.

    ``account`` is a part of an address or name, of who did it or whom it was about. ``after``
    is the last row the reader has.

    Raises:
        PermissionDeniedError: If the requester may not read it.
    """
    from cognee.modules.users.permissions.methods import has_user_management_permission

    from .administrators import require_administrator

    if tenant_id is None:
        await require_administrator(requester)
        condition = AccessEvent.id.is_not(None)
    else:
        await has_user_management_permission(requester.id, tenant_id)
        condition = AccessEvent.tenant_id == tenant_id
    if kind is not None:
        condition &= AccessEvent.action.in_(_list_actions(kind))
    if after is not None:
        condition &= AccessEvent.id < after
    async with get_relational_engine().get_async_session() as session:
        events = (await session.scalars(_find(condition, account).limit(limit + 1))).all()
    return {"rows": [_describe(event) for event in events[:limit]], "has_more": len(events) > limit}
