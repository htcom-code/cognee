"""Which message goes which way: for the whole server, and for the business of one team."""

from typing import Any
from uuid import UUID, uuid4

from pydantic import BaseModel
from sqlalchemy import and_, delete, or_, select, update

from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.approval.administrators import require_administrator
from cognee.modules.users.approval.history import record_event, record_team_setting
from cognee.modules.users.methods.get_principal_configuration import (
    get_principal_all_configuration,
)
from cognee.modules.users.methods.store_principal_configuration import (
    store_principal_configuration,
)
from cognee.modules.users.models import Tenant, User
from cognee.modules.users.permissions.methods import has_user_management_permission
from cognee.modules.users.server_settings import (
    SettingEvent,
    change_server_setting,
    read_server_setting,
)

from .errors import SendingError
from .events import EVENTS, TEAM_EVENTS, NotifyEvent
from .mail import get_mail_server
from .mcp_client import check_address, get_public_ip, open_session
from .models import Notice, NoticeDelivery, NotificationWay, _now
from .secret_box import lock, unlock
from .tools import ReadCall, ToolCall, describe_tool, fill, find_fields, write_test_words

_NAME = "notifications"


class WayChange(BaseModel):
    """An MCP server as somebody writes it down. Without an id it is new."""

    id: UUID | None = None
    name: str
    address: str
    # Left out, the stored one stays, but only for the address it was given for.
    credential: str | None = None
    post: ToolCall
    ticket_at: str | None = None
    close: ToolCall | None = None
    read: ReadCall | None = None


async def require_scope(tenant_id: UUID | None, requester: User) -> None:
    """Raises PermissionDeniedError unless they run the server, or the team if one is named."""
    if tenant_id is None:
        await require_administrator(requester)
    else:
        await has_user_management_permission(requester.id, tenant_id)


async def get_choices(tenant_id: UUID | None) -> dict[str, dict[str, Any]]:
    """What was chosen, by event: ``{"mail": bool, "to": [ids of ways]}``."""
    if tenant_id is None:
        return (await read_server_setting(_NAME))[0]
    for record in await get_principal_all_configuration(tenant_id):
        if record["name"] == _NAME:
            return record["configuration"]
    return {}


async def get_routes(event: str, tenant_id: UUID | None) -> tuple[bool, set[UUID]]:
    """Whether a message goes out by mail, and to which ways.

    A team decides about the mail of its business, and the server while the team has not. The
    ways are those of both: what one chose is not taken away by the other.
    """
    of_server = (await get_choices(None)).get(event, {})
    of_team = (await get_choices(tenant_id)).get(event, {}) if tenant_id else {}
    mail = of_team.get("mail", of_server.get("mail", True))
    return mail, {UUID(id_) for id_ in [*of_server.get("to", []), *of_team.get("to", [])]}


def _of_scope(tenant_id: UUID | None):
    column = NotificationWay.tenant_id
    return column.is_(None) if tenant_id is None else column == tenant_id


def _failures_of(tenant_id: UUID | None):
    """Administrators see every mail and their own ways, a team what is about it."""
    if tenant_id is None:
        return NotificationWay.tenant_id.is_(None)
    return and_(
        Notice.tenant_id == tenant_id,
        or_(NoticeDelivery.way_id.is_(None), NotificationWay.tenant_id == tenant_id),
    )


def _failed():
    return or_(
        NoticeDelivery.state == "failed",
        and_(NoticeDelivery.state == "waiting", NoticeDelivery.problem.is_not(None)),
    )


async def get_notification_settings(tenant_id: UUID | None, requester: User) -> dict[str, Any]:
    """The ways, what goes where, and what could not be sent, the newest first.

    Raises:
        PermissionDeniedError: As ``require_scope``.
    """
    await require_scope(tenant_id, requester)
    async with get_relational_engine().get_async_session() as session:
        ways = (
            await session.scalars(
                select(NotificationWay)
                .where(_of_scope(tenant_id))
                .order_by(NotificationWay.name, NotificationWay.id)
            )
        ).all()
        failures = (
            await session.execute(
                select(NoticeDelivery, Notice.event, NotificationWay.name)
                .join(Notice, Notice.id == NoticeDelivery.notice_id)
                .outerjoin(NotificationWay, NotificationWay.id == NoticeDelivery.way_id)
                .where(_failures_of(tenant_id), _failed())
                .order_by(NoticeDelivery.created_at.desc(), NoticeDelivery.id)
            )
        ).all()
    there = {str(way.id) for way in ways}
    events = []
    for event in EVENTS:
        if tenant_id is not None and event not in TEAM_EVENTS:
            continue
        mail, to = await get_routes(event, tenant_id)
        to_here = sorted(there & {str(id_) for id_ in to})
        events.append({"id": event, "mail": mail, "to": to_here})
    return {
        "mail_works": await get_mail_server() is not None,
        "ways": [
            {
                "id": str(way.id),
                "name": way.name,
                "address": way.address,
                "credential_set": way.credential is not None,
                "post": way.post,
                "ticket_at": way.ticket_at,
                "close": way.close,
                "read": way.read,
            }
            for way in ways
        ],
        "events": events,
        "failures": [
            {
                "id": str(delivery.id),
                "event": event,
                "way": way,
                "at": delivery.created_at,
                "tries": delivery.tries,
                "problem": delivery.problem,
                "next_at": delivery.next_at if delivery.state == "waiting" else None,
            }
            for delivery, event, way in failures
        ],
    }


async def choose(
    tenant_id: UUID | None, event: NotifyEvent, mail: bool, to: list[UUID], requester: User
) -> None:
    """Say which way a message goes from now on.

    Raises:
        PermissionDeniedError: As ``require_scope``.
        EntityNotFoundError: If a way is gone, or a team has no say in this event.
    """
    await require_scope(tenant_id, requester)
    if tenant_id is not None and event not in TEAM_EVENTS:
        raise EntityNotFoundError(message="A team has no such notification.")
    async with get_relational_engine().get_async_session() as session:
        ways = await session.execute(
            select(NotificationWay.id, NotificationWay.name).where(_of_scope(tenant_id))
        )
        names = {str(id_): name for id_, name in ways}
    if not {str(id_) for id_ in to} <= names.keys():
        raise EntityNotFoundError(message="One of these MCP servers is gone.")
    setting_event = SettingEvent("notifications_changed", requester, names=names)
    choice = {"mail": mail, "to": [str(id_) for id_ in dict.fromkeys(to)]}
    if tenant_id is None:
        await change_server_setting(
            _NAME,
            lambda stored: {**stored, event: choice},
            setting_event,
        )
    else:
        stored = await get_choices(tenant_id)
        await store_principal_configuration(tenant_id, _NAME, {**stored, event: choice})
        await record_team_setting(
            tenant_id,
            setting_event,
            {event: stored.get(event, {})},
            {event: choice},
        )


async def _get_way(tenant_id: UUID | None, way_id: UUID) -> NotificationWay:
    async with get_relational_engine().get_async_session() as session:
        way = await session.scalar(
            select(NotificationWay).where(NotificationWay.id == way_id, _of_scope(tenant_id))
        )
    if way is None:
        raise EntityNotFoundError(message="This MCP server is gone.")
    return way


async def _get_credential(
    tenant_id: UUID | None, way_id: UUID | None, address: str, credential: str | None
) -> str | None:
    """What was typed, else what is stored for this very address."""
    if credential or way_id is None:
        return credential
    way = await _get_way(tenant_id, way_id)
    return unlock(way.credential) if way.address == address else None


async def list_way_tools(
    tenant_id: UUID | None,
    requester: User,
    *,
    address: str,
    credential: str | None,
    way_id: UUID | None,
) -> list[dict[str, Any]]:
    """Ask an MCP server what it can do. Nothing is saved.

    Raises:
        PermissionDeniedError: As ``require_scope``.
        SendingError: If it does not answer, or its address is not for this requester.
    """
    await require_scope(tenant_id, requester)
    credential = await _get_credential(tenant_id, way_id, address, credential)
    async with open_session(address, credential, public_only=tenant_id is not None) as session:
        tools = await session.list_tools()
    return [describe_tool(tool) for tool in tools]


async def _try(
    tenant_id: UUID | None, way: WayChange, call: ToolCall, words: dict[str, str]
) -> list[dict[str, str]]:
    credential = await _get_credential(tenant_id, way.id, way.address, way.credential)
    async with open_session(way.address, credential, public_only=tenant_id is not None) as session:
        answer = await session.call_tool(call.tool, fill(call, words))
    return find_fields(answer)


async def test_way(
    tenant_id: UUID | None, way: WayChange, requester: User, language: str
) -> list[dict[str, str]]:
    """Send an example with what is written in ``way``, and give the fields of the answer.

    Raises as ``list_way_tools``.
    """
    await require_scope(tenant_id, requester)
    words = await write_test_words(way.post, language, requester, asks=way.read is not None)
    return await _try(tenant_id, way, way.post, words)


# Not a test of ours, although pytest would take it for one.
test_way.__test__ = False  # type: ignore[attr-defined]


async def try_read(
    tenant_id: UUID | None, way: WayChange, read: ToolCall, ticket: str, requester: User
) -> list[dict[str, str]]:
    """Read the answers in one ticket and give their fields. Nothing is decided.

    Raises as ``list_way_tools``.
    """
    await require_scope(tenant_id, requester)
    return await _try(tenant_id, way, read, {"ticket": ticket})


async def _record_way(
    session,
    tenant_id: UUID | None,
    requester: User,
    name: str,
    what: str,
    secret: str | None = None,
) -> None:
    record_event(
        session,
        "notifications_changed",
        actor=requester,
        team=await session.get(Tenant, tenant_id) if tenant_id else None,
        details={"subject": name, "after": what, **({"secret": "changed"} if secret else {})},
    )


async def save_way(
    tenant_id: UUID | None, change: WayChange, requester: User, language: str
) -> None:
    """Raises as ``list_way_tools``, and CogneeConfigurationError without a key to encrypt with."""
    await require_scope(tenant_id, requester)
    check_address(change.address)
    if tenant_id is not None:
        # Asked once more when it is saved: it may have led elsewhere when it was tried.
        await get_public_ip(change.address)
    if (change.close or change.read) and not change.ticket_at:
        raise SendingError("tool_failed", "Say where the number of the ticket is.")
    values = {
        "name": change.name,
        "address": change.address,
        "post": change.post.to_json(),
        "ticket_at": change.ticket_at,
        "close": change.close.to_json() if change.close else None,
        "read": change.read.to_json() if change.read else None,
        "language": language,
    }
    if change.credential:
        values["credential"] = lock(change.credential)
    async with get_relational_engine().get_async_session() as session:
        if change.id is None:
            session.add(NotificationWay(id=uuid4(), tenant_id=tenant_id, **values))
        else:
            way = await _get_way(tenant_id, change.id)
            if way.address != change.address:
                values.setdefault("credential", None)
            await session.execute(
                update(NotificationWay).where(NotificationWay.id == way.id).values(**values)
            )
        await _record_way(session, tenant_id, requester, change.name, "saved", change.credential)
        await session.commit()


async def remove_way(tenant_id: UUID | None, way_id: UUID, requester: User) -> None:
    """With it goes what was still to be sent there."""
    await require_scope(tenant_id, requester)
    way = await _get_way(tenant_id, way_id)
    async with get_relational_engine().get_async_session() as session:
        await session.execute(delete(NoticeDelivery).where(NoticeDelivery.way_id == way.id))
        await session.execute(delete(NotificationWay).where(NotificationWay.id == way.id))
        await _record_way(session, tenant_id, requester, way.name, "removed")
        await session.commit()


async def retry(tenant_id: UUID | None, delivery_id: UUID, requester: User) -> None:
    """Send a failed message again now.

    Raises:
        PermissionDeniedError: As ``require_scope``.
        EntityNotFoundError: If there is no such failure here, or it was sent by now.
    """
    await require_scope(tenant_id, requester)
    async with get_relational_engine().get_async_session() as session:
        found = await session.scalar(
            select(NoticeDelivery.id)
            .join(Notice, Notice.id == NoticeDelivery.notice_id)
            .outerjoin(NotificationWay, NotificationWay.id == NoticeDelivery.way_id)
            .where(NoticeDelivery.id == delivery_id, _failures_of(tenant_id), _failed())
        )
        if found is None:
            raise EntityNotFoundError(message="This message was sent by now.")
        await session.execute(
            update(NoticeDelivery)
            .where(NoticeDelivery.id == delivery_id)
            .values(state="waiting", next_at=_now(), problem=None)
        )
        await session.commit()
