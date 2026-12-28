from typing import Literal

from sqlalchemy.ext.asyncio import AsyncSession

from cognee.modules.users.models import User
from cognee.modules.users.models.UserApiKey import UserApiKey


async def record_key(
    session: AsyncSession, action: Literal["key_issued", "key_revoked"], key: UserApiKey
) -> None:
    """Write to the audit record that a person made or ended a key, in the caller's transaction.

    A key of an agent is written as one of the person who created the agent: only they manage it,
    and the address of an agent is made up. The key's name is written, never the key.
    """
    # The record reads users, and this package is part of them.
    from cognee.modules.users.approval.history import record_event

    person = await session.get_one(User, key.user_id)
    if person.parent_user_id is not None:
        person = await session.get_one(User, person.parent_user_id)
    record_event(session, action, user=person, actor=person, reason=key.name)
