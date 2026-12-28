from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import selectinload

from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.infrastructure.databases.relational import get_relational_engine

from ..connections.credential import work_in_own_team
from ..models import User


async def get_user(user_id: UUID):
    db_engine = get_relational_engine()

    async with db_engine.get_async_session() as session:
        user = (
            await session.execute(
                select(User)
                .options(selectinload(User.roles), selectinload(User.tenants))
                .where(User.id == user_id)
            )
        ).scalar()

        if not user:
            raise EntityNotFoundError(message=f"Could not find user: {user_id}")

        return user


async def get_signed_in_user(user_id: UUID) -> User:
    """The user, for a check of what they may do now.

    When the current request is theirs, they are in the team its connection is for, which
    may be another one than they chose in the web UI (``get_user``).
    """
    user = await get_user(user_id)
    work_in_own_team(user)
    return user
