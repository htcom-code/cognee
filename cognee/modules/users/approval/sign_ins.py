"""Sign-ins in the audit record. Written after the answer, which they never delay or fail."""

from sqlalchemy import func, select

from cognee.infrastructure.background_tasks import start_detached_background_task
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.models import AccessEvent, User
from cognee.shared.logging_utils import get_logger

from .access import WAITING, is_shut_out
from .history import record_event

logger = get_logger("sign_ins")


async def _record(user: User, way: str, reason: str | None) -> None:
    try:
        async with get_relational_engine().get_async_session() as session:
            details = {"way": way}
            if reason is not None:
                last = select(func.coalesce(func.max(AccessEvent.id), 0)).where(
                    AccessEvent.user_id == user.id, AccessEvent.action == "signed_in"
                )
                failed = await session.scalar(
                    select(func.count())
                    .select_from(AccessEvent)
                    .where(
                        AccessEvent.user_id == user.id,
                        AccessEvent.action == "sign_in_failed",
                        AccessEvent.id > last.scalar_subquery(),
                    )
                )
                details |= {"tries": str(failed + 1)}
            record_event(
                session,
                "signed_in" if reason is None else "sign_in_failed",
                user=user,
                actor=user,
                reason=reason,
                details=details,
            )
            await session.commit()
    except Exception:
        logger.exception("A sign-in was not written to the audit record.")


def record_sign_in(user: User, way: str) -> None:
    """``way`` is "password" or the key of a login provider."""
    start_detached_background_task(_record(user, way, None))


def record_refused_sign_in(user: User, way: str) -> None:
    """For an account there is. What else was typed is kept nowhere: it may be a password."""
    if is_shut_out(user):
        reason = "not_approved" if user.account_status == WAITING else "turned_off"
    else:
        reason = "wrong_password" if user.is_active else "turned_off"
    start_detached_background_task(_record(user, way, reason))
