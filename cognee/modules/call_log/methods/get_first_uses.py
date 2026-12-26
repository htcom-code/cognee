from typing import NamedTuple
from uuid import UUID

from sqlalchemy import exists, select

from cognee.infrastructure.databases.relational import get_relational_engine

from ..models import CallLog

_QUESTIONS = ("search", "recall", "responses")


class FirstUses(NamedTuple):
    asked: bool
    connected: bool


async def get_first_uses(user_id: UUID) -> FirstUses:
    """Whether the user has asked a question, and used a tool or a program, as far as rows go back."""
    done = (CallLog.user_id == user_id, CallLog.success.is_(True))
    async with get_relational_engine().get_async_session() as session:
        row = await session.execute(
            select(
                exists().where(*done, CallLog.action.in_(_QUESTIONS)),
                exists().where(*done, CallLog.source != "web"),
            )
        )
        return FirstUses(*row.one())
