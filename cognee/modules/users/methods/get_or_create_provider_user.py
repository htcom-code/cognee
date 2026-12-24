from uuid import UUID

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.authentication.provider_login import ProviderLoginError
from cognee.modules.users.get_user_db import get_user_db_context
from cognee.modules.users.models import User, UserTenant

from .create_user import NO_PASSWORD_SENTINEL


async def get_or_create_provider_user(email: str, team_id: UUID | None = None) -> User:
    """Return the account of an address a login provider verified, creating it at first login.

    The address is the identity, so the same person gets one account through every provider.
    Accounts created here have no password. One that has a password is refused, not taken
    over: sign-up does not check addresses, so whoever created it may not own the address
    and would keep their password to it. An agent's address is assigned by the server and
    names no person.

    A new account joins ``team_id`` in the transaction that creates it. An existing one is
    left as it is, so a member who was removed from the team does not come back by logging in.
    """
    async with (
        get_relational_engine().get_async_session() as session,
        get_user_db_context(session) as user_db,
    ):
        user = await user_db.get_by_email(email)
        if user is None:
            user = User(
                email=email.lower(),
                hashed_password=NO_PASSWORD_SENTINEL,
                is_verified=True,
                tenant_id=team_id,
            )
            session.add(user)
            if team_id is not None:
                await session.flush()
                session.add(UserTenant(user_id=user.id, tenant_id=team_id))
            await session.commit()
            await session.refresh(user)
            return user

        if user.hashed_password != NO_PASSWORD_SENTINEL or user.parent_user_id is not None:
            raise ProviderLoginError("account_exists")
        if not user.is_active:
            raise ProviderLoginError("account_inactive")
        return user
