"""Signing up with an address and a password. The account exists once the address is confirmed.

Every answer is the same for an address that has an account already: its owner gets another mail.
"""

import secrets
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, select, update

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.approval.administrators import claim_first_administrator
from cognee.modules.users.approval.config import account_approval_enabled
from cognee.modules.users.authentication.login_settings import (
    is_address_allowed,
    sign_up_is_open,
)
from cognee.modules.users.authentication.provider_login import get_provider_login_config
from cognee.modules.users.authentication.refresh_token import hash_token
from cognee.modules.users.connections.credential import as_utc
from cognee.modules.users.methods.add_verified_account import add_verified_account
from cognee.modules.users.models import SignUp
from cognee.modules.users.tenants.methods.login_team import get_login_team_id

from .errors import PasswordAccountError
from .mails import send_account_mail
from .passwords import find_account, hash_new_password

_LIFETIME = timedelta(hours=24)


async def _require_open(email: str) -> None:
    if not await sign_up_is_open():
        raise PasswordAccountError("closed", "This server takes no new accounts with a password.")
    if not await is_address_allowed(email):
        raise PasswordAccountError("not_allowed", "This server does not take this address.")


async def sign_up(email: str, password: str, language: str) -> None:
    """Send a link to confirm the address.

    Raises:
        PasswordAccountError: If sign-up is closed, the address is not allowed, the password is
            too short, or the mail cannot be sent.
    """
    email = email.lower()
    await _require_open(email)
    # Before looking for an account, so that both ways take as long.
    hashed_password = await hash_new_password(password)
    if await find_account(email) is not None:
        await send_account_mail("hasAccount", email, "/forgot", language)
        return
    token, now = secrets.token_urlsafe(32), datetime.now(timezone.utc)
    async with get_relational_engine().get_async_session() as session:
        await session.execute(
            delete(SignUp).where((SignUp.email == email) | (SignUp.expires_at <= now))
        )
        session.add(
            SignUp(
                email=email,
                hashed_password=hashed_password,
                token_hash=hash_token(token),
                expires_at=now + _LIFETIME,
            )
        )
        await session.commit()
    await send_account_mail("confirm", email, f"/confirm/{token}", language)


async def send_confirmation_again(email: str, language: str) -> None:
    """With a new link; the older one stops working. Raises as ``sign_up``."""
    email = email.lower()
    await _require_open(email)
    token, now = secrets.token_urlsafe(32), datetime.now(timezone.utc)
    async with get_relational_engine().get_async_session() as session:
        renewed = await session.execute(
            update(SignUp)
            .where(SignUp.email == email, SignUp.expires_at > now)
            .values(token_hash=hash_token(token), expires_at=now + _LIFETIME)
        )
        await session.commit()
    if renewed.rowcount > 0:
        await send_account_mail("confirm", email, f"/confirm/{token}", language)
    elif await find_account(email) is not None:
        await send_account_mail("hasAccount", email, "/forgot", language)


async def confirm_sign_up(token: str) -> bool:
    """Make the account. Returns whether it can be used, or waits for an administrator.

    Raises:
        PasswordAccountError: If the link does not work any more, or sign-up was closed since.
    """
    expired = PasswordAccountError("link_expired", "This link does not work any more.")
    async with get_relational_engine().get_async_session() as session:
        asked = await session.scalar(select(SignUp).where(SignUp.token_hash == hash_token(token)))
    if asked is None or as_utc(asked.expires_at) <= datetime.now(timezone.utc):
        raise expired
    await _require_open(asked.email)
    config = await get_provider_login_config()
    team_id = await get_login_team_id(config) if config else None
    # The same person may have come in with a provider meanwhile.
    exists = await find_account(asked.email) is not None
    async with get_relational_engine().get_async_session() as session:
        used = await session.execute(delete(SignUp).where(SignUp.id == asked.id))
        if used.rowcount == 0:
            raise expired
        if exists:
            await session.commit()
            raise expired
        user = await add_verified_account(session, asked.email, asked.hashed_password, team_id)
        await session.commit()
        await session.refresh(user)
    if account_approval_enabled() and await claim_first_administrator(user):
        return True
    return user.is_active
