from sqlalchemy import ColumnElement, or_, select

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.models import User
from cognee.modules.users.models.UserApiKey import UserApiKey


def is_managed_by(user: User) -> ColumnElement[bool]:
    """The accounts whose keys ``user`` manages: their own and those of their agents."""
    return or_(User.id == user.id, User.parent_user_id == user.id)


async def get_managed_api_keys(user: User) -> list[tuple[UserApiKey, User]]:
    """Every key ``user`` can revoke, oldest first, with the account that holds it."""
    async with get_relational_engine().get_async_session() as session:
        rows = await session.execute(
            select(UserApiKey, User)
            .join(User, User.id == UserApiKey.user_id)
            .where(is_managed_by(user))
            .order_by(UserApiKey.created_at)
        )
        return [(api_key, holder) for api_key, holder in rows.unique()]
