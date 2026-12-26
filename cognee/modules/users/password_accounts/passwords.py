"""Passwords of people: the rule, a new one by mail, and changing one's own.

Tokens of logins and AI tools carry a fingerprint of the password, so a new one ends them all.
"""

import asyncio
import hmac
from uuid import UUID

import jwt
from fastapi_users.jwt import decode_jwt, generate_jwt
from fastapi_users.password import PasswordHelper
from sqlalchemy import func, select, update

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.notifications.mail import get_mail_server
from cognee.modules.users.approval.access import may_sign_in
from cognee.modules.users.approval.history import Action, record_event
from cognee.modules.users.authentication.get_auth_secret import get_auth_secret
from cognee.modules.users.authentication.password_bound_jwt_strategy import password_fingerprint
from cognee.modules.users.methods.create_user import NO_PASSWORD_SENTINEL
from cognee.modules.users.models import User
from cognee.shared.logging_utils import get_logger

from .errors import PasswordAccountError
from .mails import send_account_mail

logger = get_logger("password_accounts")

# With the texts of the screens and mails, which name both.
PASSWORD_LENGTH = 12
_RESET_SECONDS = 60 * 60
_AUDIENCE = ["cognee:password-reset"]


async def hash_new_password(password: str) -> str:
    """Raises PasswordAccountError for one that is too short."""
    if len(password) < PASSWORD_LENGTH:
        raise PasswordAccountError(
            "too_short", f"A password has at least {PASSWORD_LENGTH} characters."
        )
    # In a thread: it is slow on purpose.
    return await asyncio.to_thread(PasswordHelper().hash, password)


def has_password(user: User) -> bool:
    """Whether the account is a person's who signs in with one. Others came with a provider."""
    return (
        user.hashed_password != NO_PASSWORD_SENTINEL
        and user.parent_user_id is None
        and may_sign_in(user)
    )


async def find_account(email: str) -> User | None:
    async with get_relational_engine().get_async_session() as session:
        return await session.scalar(select(User).where(func.lower(User.email) == email.lower()))


def _secret() -> str:
    return get_auth_secret("FASTAPI_USERS_RESET_PASSWORD_TOKEN_SECRET")


async def require_mail_server() -> None:
    """Raises PasswordAccountError without one, whatever address was asked about."""
    if await get_mail_server() is None:
        raise PasswordAccountError("mail_fails", "This server cannot send mail.")


async def send_reset_link(email: str, language: str) -> None:
    """Send the link if there is an account with a password for ``email``.

    To be run after the response: how long it takes, or that it fails, would tell the caller
    whether there is an account.
    """
    user = await find_account(email)
    if user is None or not has_password(user):
        return
    claims = {
        "sub": str(user.id),
        "aud": _AUDIENCE,
        # The link works until the password changes, so once.
        "pwd": password_fingerprint(_secret(), user.hashed_password),
    }
    token = generate_jwt(claims, _secret(), _RESET_SECONDS)
    try:
        await send_account_mail("reset", user.email, f"/reset/{token}", language)
    except PasswordAccountError as error:
        logger.error("The mail for a new password was not sent to user %s: %s", user.id, error)


async def read_reset_link(token: str) -> User:
    """Whose password it changes. Raises PasswordAccountError when it does not work any more."""
    expired = PasswordAccountError("link_expired", "This link does not work any more.")
    try:
        claims = decode_jwt(token, _secret(), _AUDIENCE)
    except jwt.PyJWTError:
        raise expired from None
    async with get_relational_engine().get_async_session() as session:
        user = await session.get(User, UUID(claims["sub"]))
    if (
        user is None
        or not has_password(user)
        or not hmac.compare_digest(
            claims["pwd"], password_fingerprint(_secret(), user.hashed_password)
        )
    ):
        raise expired
    return user


async def _replace_password(user: User, hashed_password: str, action: Action) -> bool:
    """False when it was changed since ``user`` was read."""
    users = User.__table__
    async with get_relational_engine().get_async_session() as session:
        changed = await session.execute(
            update(users)
            .where(users.c.id == user.id, users.c.hashed_password == user.hashed_password)
            .values(hashed_password=hashed_password)
        )
        if changed.rowcount > 0:
            record_event(session, action, user=user, actor=user)
        await session.commit()
    return changed.rowcount > 0


async def reset_password(token: str, password: str) -> None:
    """Raises PasswordAccountError for a link that does not work, or a short password."""
    user = await read_reset_link(token)
    if not await _replace_password(user, await hash_new_password(password), "password_reset"):
        raise PasswordAccountError("link_expired", "This link does not work any more.")


async def change_own_password(user: User, current: str, password: str) -> User:
    """Return the account as it is then, to sign this browser in again.

    Raises:
        PasswordAccountError: If ``current`` is wrong, there is none, or the new one is too short.
    """
    wrong = PasswordAccountError("wrong", "The current password is not right.")
    if not has_password(user):
        raise PasswordAccountError(
            "not_allowed", "An account that logs in with a provider has no password."
        )
    right, _ = await asyncio.to_thread(
        PasswordHelper().verify_and_update, current, user.hashed_password
    )
    if not right:
        raise wrong
    if not await _replace_password(user, await hash_new_password(password), "password_changed"):
        raise wrong
    async with get_relational_engine().get_async_session() as session:
        return await session.get_one(User, user.id)
