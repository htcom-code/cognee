"""Sends what is to be told, tries again what failed, and reads the answers in tickets.

It runs in every process of the API server. A message is claimed in the database before it is
sent, so of two processes one sends it.
"""

import asyncio
from collections import defaultdict
from collections.abc import AsyncIterator, Awaitable, Iterable
from contextlib import asynccontextmanager, suppress
from datetime import timedelta
from uuid import UUID, uuid4

from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.approval.administrators import list_administrator_ids
from cognee.modules.users.models import TeamJoinRequest, Tenant, User, UserTenant
from cognee.modules.users.team_access import get_own_level
from cognee.modules.users.tenants.methods.get_users_in_tenant import list_members
from cognee.shared.logging_utils import get_logger

from .errors import SendingError
from .events import DECIDED
from .mail import get_mail_server, send_mail
from .mcp_client import McpSession, open_session
from .models import Notice, NoticeDelivery, NotificationWay, _now
from .secret_box import unlock
from .settings import get_routes
from .texts import DEFAULT_LANGUAGE, say, write_message
from .tickets import decide, describe_outcome, find_new_answers, is_waiting
from .tools import ReadCall, ToolCall, fill, get_field, write_words

logger = get_logger("notifications")

_ROUND_SECONDS = 5
_TICKETS_SECONDS = 60
# After each try that failed. After the last one it is given up, and "send now" still works.
_WAITS = tuple(timedelta(minutes=minutes) for minutes in (1, 5, 30, 120, 720))
# A process that ended while it sent: another one sends it after this time.
_CLAIM = timedelta(minutes=10)
_PROBLEMS = {"no_answer": "noAnswer", "no_security": "noAnswer"}


async def _add_requests_to_teams(session: AsyncSession, user: User) -> None:
    """The account is approved: now the teams hear that the person would like to join."""
    rows = await session.execute(
        select(TeamJoinRequest, Tenant.name)
        .join(Tenant, Tenant.id == TeamJoinRequest.tenant_id)
        .where(TeamJoinRequest.user_id == user.id, TeamJoinRequest.state == "waiting")
    )
    for request, team in rows.all():
        told = select(Notice.id).where(
            Notice.request_id == request.id, Notice.event == "joinRequest"
        )
        if await session.scalar(told.limit(1)) is None:
            session.add(
                Notice(
                    event="joinRequest",
                    user_id=user.id,
                    tenant_id=request.tenant_id,
                    request_id=request.id,
                    details={
                        "person": user.email,
                        "actor": user.email,
                        "team": team,
                        "access": None,
                        "message": request.message,
                        "answer": None,
                        "refused": False,
                    },
                )
            )


async def _list_places(user: User) -> list[dict[str, str]]:
    async with get_relational_engine().get_async_session() as session:
        teams = await session.execute(
            select(Tenant.id, Tenant.name)
            .join(UserTenant, UserTenant.tenant_id == Tenant.id)
            .where(UserTenant.user_id == user.id)
            .order_by(Tenant.name, Tenant.id)
        )
        places = teams.tuples().all()
    return [{"team": name, "access": await get_own_level(user, id_)} for id_, name in places]


async def _list_recipients(notice: Notice) -> Iterable[UUID]:
    if notice.event not in DECIDED:
        return [notice.user_id]
    if notice.tenant_id is None:
        return await list_administrator_ids()
    return [
        UUID(member["id"])
        for member in await list_members(notice.tenant_id)
        if member["access"] == "admin" and member["account_status"] is None
    ]


async def _plan(notice: Notice, mail_works: bool) -> None:
    """Decide who gets the notice, and which way."""
    mail, ways = await get_routes(notice.event, notice.tenant_id)
    recipients = await _list_recipients(notice) if mail and mail_works else []
    details, approved = None, None
    if notice.event == "accountApproved":
        async with get_relational_engine().get_async_session() as session:
            approved = await session.get(User, notice.user_id)
        details = {**notice.details, "places": await _list_places(approved)}
    async with get_relational_engine().get_async_session() as session:
        claimed = await session.execute(
            update(Notice)
            .where(Notice.id == notice.id, Notice.planned_at.is_(None))
            .values(planned_at=_now(), **({"details": details} if details else {}))
        )
        if claimed.rowcount == 0:
            return
        there = await session.scalars(
            select(NotificationWay.id).where(NotificationWay.id.in_(ways))
        )
        for way_id in there.all():
            session.add(NoticeDelivery(notice_id=notice.id, kind="post", way_id=way_id))
        for user_id in recipients:
            session.add(NoticeDelivery(notice_id=notice.id, kind="mail", recipient_id=user_id))
        if approved is not None and approved.is_active:
            await _add_requests_to_teams(session, approved)
        await session.commit()


async def _plan_new() -> None:
    async with get_relational_engine().get_async_session() as session:
        notices = (
            await session.scalars(
                select(Notice).where(Notice.planned_at.is_(None)).order_by(Notice.created_at)
            )
        ).all()
    if notices:
        mail_works = await get_mail_server() is not None
        for notice in notices:
            await _plan(notice, mail_works)


async def _change(delivery_id: UUID, **values) -> None:
    async with get_relational_engine().get_async_session() as session:
        await session.execute(
            update(NoticeDelivery).where(NoticeDelivery.id == delivery_id).values(**values)
        )
        await session.commit()


async def _claim(delivery: NoticeDelivery) -> bool:
    async with get_relational_engine().get_async_session() as session:
        claimed = await session.execute(
            update(NoticeDelivery)
            .where(
                NoticeDelivery.id == delivery.id,
                NoticeDelivery.state == "waiting",
                NoticeDelivery.next_at <= _now(),
            )
            .values(next_at=_now() + _CLAIM, tries=NoticeDelivery.tries + 1)
        )
        await session.commit()
    return claimed.rowcount == 1


async def _drop(delivery: NoticeDelivery) -> None:
    async with get_relational_engine().get_async_session() as session:
        await session.execute(delete(NoticeDelivery).where(NoticeDelivery.id == delivery.id))
        await session.commit()


def _open_way(way: NotificationWay):
    # What a team registered stays outside of the network of the server, at every call.
    return open_session(way.address, unlock(way.credential), public_only=way.tenant_id is not None)


async def _call(way: NotificationWay, call: ToolCall, words: dict[str, str]):
    async with _open_way(way) as session:
        return await session.call_tool(call.tool, fill(call, words))


async def _send_mail(notice: Notice, delivery: NoticeDelivery) -> dict:
    server = await get_mail_server()
    async with get_relational_engine().get_async_session() as session:
        user = await session.get(User, delivery.recipient_id)
    if server is None:
        raise SendingError("no_answer", "No mail server is set up.")
    language = user.language or DEFAULT_LANGUAGE
    await send_mail(server, user.email, write_message(notice, language), language)
    return {}


async def _send_to_way(notice: Notice, delivery: NoticeDelivery, way: NotificationWay) -> dict:
    if delivery.kind == "post":
        call = ToolCall.model_validate(way.post)
        words = await write_words(call, notice, way.language, asks=way.read is not None)
        answer = await _call(way, call, words)
        ticket = get_field(answer, way.ticket_at) if way.ticket_at else None
        waits = ticket is not None and notice.event in DECIDED and bool(way.close or way.read)
        return {"ticket": ticket, "open": waits}
    if delivery.kind == "close":
        call, word = way.close, "decision"
    else:
        call, word = way.read and way.read["tell"], "notice"
    # Whoever changed the way since then wants nothing written there any more.
    if call is not None:
        words = {
            "title": write_message(notice, way.language).title,
            "text": delivery.text,
            "team": notice.details["team"] or "",
            "person": notice.details["person"],
            "ticket": delivery.ticket,
            word: delivery.text,
        }
        await _call(way, ToolCall.model_validate(call), words)
    return {}


async def _send(notice: Notice, delivery: NoticeDelivery, way: NotificationWay | None) -> bool:
    """False when the other side does not answer at all, so that the rest can wait."""
    asks = delivery.kind in ("mail", "post") and notice.event in DECIDED
    if asks and not await is_waiting(notice):
        # Somebody decided it by now, or it was withdrawn: there is nothing to ask for.
        await _drop(delivery)
        return True
    if not await _claim(delivery):
        return True
    try:
        if way is None:
            sent = await _send_mail(notice, delivery)
        else:
            sent = await _send_to_way(notice, delivery, way)
    except Exception as error:
        problem = error.error_code if isinstance(error, SendingError) else "unknown"
        if problem == "unknown":
            logger.exception("A notification could not be sent.")
        given_up = delivery.tries >= len(_WAITS)
        wait = timedelta() if given_up else _WAITS[delivery.tries]
        await _change(
            delivery.id,
            state="failed" if given_up else "waiting",
            next_at=_now() + wait,
            problem=_PROBLEMS.get(problem, "unknown" if problem == "unknown" else "refused"),
        )
        return problem != "no_answer"
    await _change(delivery.id, state="sent", problem=None, **sent)
    return True


async def _send_all(waiting: list[tuple]) -> None:
    for one in waiting:
        if not await _send(*one):
            break


async def _together(work: Iterable[Awaitable[None]]) -> None:
    """One server that hangs does not keep the others waiting, nor does one that fails."""
    for result in await asyncio.gather(*work, return_exceptions=True):
        if isinstance(result, Exception):
            logger.error("Notifications: %s", result, exc_info=result)


async def _send_due() -> None:
    async with get_relational_engine().get_async_session() as session:
        rows = await session.execute(
            select(Notice, NoticeDelivery, NotificationWay)
            .join(NoticeDelivery, NoticeDelivery.notice_id == Notice.id)
            .outerjoin(NotificationWay, NotificationWay.id == NoticeDelivery.way_id)
            .where(NoticeDelivery.state == "waiting", NoticeDelivery.next_at <= _now())
            .order_by(NoticeDelivery.next_at, NoticeDelivery.created_at)
        )
        by_target = defaultdict(list)
        for row in rows:
            by_target[row[1].way_id].append(tuple(row))
    await _together(_send_all(waiting) for waiting in by_target.values())


async def _tell(post: NoticeDelivery, kind: str, text: str, **changes) -> None:
    """Write into the ticket of ``post``, and note in the same step why that was needed."""
    async with get_relational_engine().get_async_session() as session:
        noted = await session.execute(
            update(NoticeDelivery)
            .where(NoticeDelivery.id == post.id, NoticeDelivery.open.is_(True))
            .values(**changes)
        )
        if noted.rowcount and text:
            session.add(
                NoticeDelivery(
                    id=uuid4(),
                    notice_id=post.notice_id,
                    kind=kind,
                    way_id=post.way_id,
                    ticket=post.ticket,
                    text=text,
                )
            )
        await session.commit()


async def _list_own_texts(notice: Notice, post: NoticeDelivery, way: NotificationWay) -> list[str]:
    words = await write_words(ToolCall.model_validate(way.post), notice, way.language, asks=True)
    async with get_relational_engine().get_async_session() as session:
        told = await session.scalars(
            select(NoticeDelivery.text).where(
                NoticeDelivery.notice_id == notice.id,
                NoticeDelivery.way_id == way.id,
                NoticeDelivery.kind != "post",
            )
        )
        return [words["title"], words["text"], *told]


async def _read_answers(
    mcp: McpSession, notice: Notice, post: NoticeDelivery, way: NotificationWay
) -> None:
    read = ReadCall.model_validate(way.read)
    answer = await mcp.call_tool(read.tool, fill(read, {"ticket": post.ticket}))
    seen, own = list(post.seen), await _list_own_texts(notice, post, way)
    for email, text, fingerprint in find_new_answers(answer, read, seen, own):
        seen.append(fingerprint)
        outcome = await decide(notice, email, text)
        if outcome == "decided":
            # The ticket hears of it as of any other decision, in ``_check_ticket``.
            await _change(post.id, seen=seen)
            return
        said = say(way.language, f"ticket.{outcome}", email=email)
        await _tell(post, "tell", said, seen=list(seen))


async def _check_ticket(
    mcp: McpSession | None, notice: Notice, post: NoticeDelivery, way: NotificationWay
) -> None:
    if mcp is not None and await is_waiting(notice):
        await _read_answers(mcp, notice, post, way)
    if not await is_waiting(notice):
        kind = "close" if way.close else "tell"
        await _tell(post, kind, await describe_outcome(notice, way.language), open=False)


async def _check_tickets_of(way: NotificationWay, tickets: list[tuple]) -> None:
    if way.read is None:
        for notice, post in tickets:
            await _check_ticket(None, notice, post, way)
        return
    try:
        async with _open_way(way) as mcp:
            for notice, post in tickets:
                try:
                    await _check_ticket(mcp, notice, post, way)
                except SendingError as error:
                    # A ticket that was deleted there does not keep the others from being read.
                    logger.warning("A ticket could not be read: %s", error.message)
                    if error.error_code == "no_answer":
                        raise
    except SendingError as error:
        # Read again in a minute. What was decided meanwhile is told even so.
        logger.warning("The tickets of %s could not be read: %s", way.name, error.message)
        for notice, post in tickets:
            await _check_ticket(None, notice, post, way)


async def check_tickets() -> None:
    """Take the decisions that were written into tickets, and write there what was decided."""
    async with get_relational_engine().get_async_session() as session:
        rows = await session.execute(
            select(Notice, NoticeDelivery, NotificationWay)
            .join(NoticeDelivery, NoticeDelivery.notice_id == Notice.id)
            .join(NotificationWay, NotificationWay.id == NoticeDelivery.way_id)
            .where(NoticeDelivery.open.is_(True))
            .order_by(NoticeDelivery.created_at)
        )
        ways, tickets = {}, defaultdict(list)
        for notice, post, way in rows:
            ways[way.id] = way
            tickets[way.id].append((notice, post))
    await _together(_check_tickets_of(ways[id_], found) for id_, found in tickets.items())


async def send_notifications() -> None:
    """One round: decide who gets what is new, and send all that is due."""
    await _plan_new()
    await _send_due()


async def _run() -> None:
    loop = asyncio.get_running_loop()
    tickets_at = loop.time()
    while True:
        try:
            await send_notifications()
            if loop.time() >= tickets_at:
                await check_tickets()
                tickets_at = loop.time() + _TICKETS_SECONDS
        except Exception:
            logger.exception("Notifications: this round failed, the next one tries again.")
        await asyncio.sleep(_ROUND_SECONDS)


@asynccontextmanager
async def notification_service() -> AsyncIterator[None]:
    """Send notifications until the API server shuts down."""
    task = asyncio.create_task(_run())
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task
