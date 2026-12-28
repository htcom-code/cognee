from uuid import UUID

from sqlalchemy import select

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.models import User
from cognee.modules.users.models.UserApiKey import UserApiKey
from cognee.shared.logging_utils import get_logger

from .exceptions import ApiKeyDeletionError, ApiKeyNotFoundError
from .get_managed_api_keys import is_managed_by
from .record_key import record_key

logger = get_logger(__name__)


async def delete_api_key(user: User, api_key_id: UUID):
    """Delete a key of ``user`` or of an agent they created."""
    relational_engine = get_relational_engine()

    async with relational_engine.get_async_session() as session:
        try:
            user_api_key = (
                await session.execute(
                    select(UserApiKey).where(
                        UserApiKey.id == api_key_id,
                        UserApiKey.user_id.in_(select(User.id).where(is_managed_by(user))),
                    )
                )
            ).scalar()

            if not user_api_key:
                raise ApiKeyNotFoundError(f"No API key found for user {user.id}.")

            await record_key(session, "key_revoked", user_api_key)
            await session.delete(user_api_key)

            await session.commit()
        except ApiKeyNotFoundError:
            raise
        except Exception:
            logger.exception(f"Failed to delete API key for user {user.id}")
            await session.rollback()

            raise ApiKeyDeletionError(f"Failed to delete API key for user {user.id}.")
