from uuid import NAMESPACE_URL, UUID, uuid5

from sqlalchemy import select

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.authentication.oidc import OIDCIdentity, OIDCLoginError
from cognee.modules.users.get_user_db import get_user_db_context
from cognee.modules.users.models import User

from .create_user import NO_PASSWORD_SENTINEL


def oidc_user_id(issuer: str, subject: str) -> UUID:
    """The account id of a provider's user.

    Derived from the issuer and subject, the only pair OpenID Connect guarantees to be
    stable and unique, so the account is found again after an email change and no table
    linking the two is needed.
    """
    return uuid5(NAMESPACE_URL, f"{issuer}#{subject}")


async def get_or_create_oidc_user(identity: OIDCIdentity) -> User:
    """Return the account of a provider's user, creating it without a password at first login.

    An existing account with the same email is refused, not taken over: registration does
    not check addresses, so whoever created that account may not own the email and would
    keep their password to it.
    """
    user_id = oidc_user_id(identity.issuer, identity.subject)

    async with (
        get_relational_engine().get_async_session() as session,
        get_user_db_context(session) as user_db,
    ):
        user = (await session.execute(select(User).filter_by(id=user_id))).scalar()
        if user is None:
            if await user_db.get_by_email(identity.email) is not None:
                raise OIDCLoginError("account_exists")
            user = await user_db.create(
                {
                    "id": user_id,
                    "email": identity.email,
                    "hashed_password": NO_PASSWORD_SENTINEL,
                    "is_verified": True,
                }
            )

        if not user.is_active:
            raise OIDCLoginError("account_inactive")
        return user
