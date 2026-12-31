"""Wishes for a service that cognee does not know, told to the server administrators."""

from datetime import datetime, timezone
from uuid import UUID, uuid4

from sqlalchemy import select, update

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.approval.administrators import is_administrator
from cognee.modules.users.approval.history import record_event
from cognee.modules.users.models import SourceWish, User


async def list_wishes(user: User) -> list[tuple[SourceWish, str | None]]:
    """The open ones, the oldest first: the user's own, and for an administrator everybody's.

    Each with the address of who wishes it, None for an own one.
    """
    wishes = (
        select(SourceWish, User.email)
        .join(User, User.id == SourceWish.user_id)
        .where(SourceWish.state == "waiting")
        .order_by(SourceWish.created_at, SourceWish.id)
    )
    if not is_administrator(user):
        wishes = wishes.where(SourceWish.user_id == user.id)
    async with get_relational_engine().get_async_session() as session:
        rows = (await session.execute(wishes)).tuples().all()
    return [(wish, None if wish.user_id == user.id else email) for wish, email in rows]


async def make_wish(name: str, message: str | None, user: User) -> None:
    """Tell the administrators, the same way as of a request for a service."""
    wish = SourceWish(id=uuid4(), user_id=user.id, name=name, message=message or None)
    async with get_relational_engine().get_async_session() as session:
        session.add(wish)
        record_event(
            session,
            "source_requested",
            user=user,
            actor=user,
            reason=wish.message,
            request_id=wish.id,
            names={"tool": name},
            details={"subject": name},
        )
        await session.commit()


async def end_wish(wish_id: UUID, user: User) -> None:
    """Take back an own one, or as an administrator put away one that was read.

    Nothing happens if it is gone, or is neither.
    """
    of_wish = (SourceWish.id == wish_id) & (SourceWish.state == "waiting")
    own = of_wish & (SourceWish.user_id == user.id)
    async with get_relational_engine().get_async_session() as session:
        name = await session.scalar(
            update(SourceWish).where(own).values(state="closed").returning(SourceWish.name)
        )
        if name is not None:
            record_event(
                session, "source_withdrawn", user=user, actor=user, details={"subject": name}
            )
        elif is_administrator(user):
            await session.execute(
                update(SourceWish)
                .where(of_wish)
                .values(state="closed", decided_at=datetime.now(timezone.utc))
            )
        await session.commit()
