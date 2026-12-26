from uuid import UUID

from sqlalchemy import update

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.models import User


async def set_language(user_id: UUID, language: str) -> None:
    """Remember the language in which the person uses the web UI."""
    async with get_relational_engine().get_async_session() as session:
        table = User.__table__
        await session.execute(update(table).where(table.c.id == user_id).values(language=language))
        await session.commit()
