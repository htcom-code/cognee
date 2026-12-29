"""The sign-in at an MCP server in the browser: OAuth as the MCP specification has it.

The ``mcp`` package finds out where to sign in, registers cognee there, and gets, renews and
revokes the tokens. It keeps them in ``mcp_logins``, encrypted. Which sign-in belongs to what is
said by a ``Login``, a new one for each time somebody signs in, so that trying another account
leaves the one in use alone.

Imported only where it is needed: the package takes Python 3.11.
"""

import hashlib
import sys
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import uuid4

from cognee.exceptions import CogneeConfigurationError

if sys.version_info < (3, 11):
    raise CogneeConfigurationError(
        "Signing in to an MCP server with a browser needs Python 3.11 on the server. "
        "With Python 3.10 register it with a key, or without signing in."
    )

from mcp.client.oauth import (
    AuthorizationFailedError,
    AuthorizationRequiredError,
    OAuthApp,
    OAuthError,
    OAuthUnavailableError,
    PreRegistrationRequiredError,
    StoreKey,
)
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.integrations.models.McpSource import McpLogin
from cognee.modules.integrations.source_apps import get_api_address
from cognee.modules.notifications.secret_box import lock, unlock
from cognee.shared.logging_utils import get_logger

from .errors import McpSourceError, SignInEndedError
from .public_client import public_client

logger = get_logger("mcp_login")

CALLBACK_PATH = "/api/v1/integrations/mcp/callback"


@dataclass(frozen=True)
class Login:
    address: str
    # Who signed in, which only they can finish.
    user: str
    name: str

    @classmethod
    def new(cls, address: str, user: str) -> "Login":
        return cls(address, user, uuid4().hex)

    def to_json(self) -> dict[str, str]:
        return asdict(self)


def _digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


class _Store:
    """An ``OAuthStore`` in the database, which all processes of the server share."""

    async def get(self, key: StoreKey) -> str | None:
        async with get_relational_engine().get_async_session() as session:
            row = await session.scalar(select(McpLogin).where(McpLogin.key == str(key), _is_kept()))
        return unlock(row.locked) if row else None

    async def compare_and_set(
        self, key: StoreKey, expected: str | None, value: str | None, ttl: int | None
    ) -> bool:
        is_expected = (
            McpLogin.key == str(key),
            McpLogin.digest == _digest(expected or ""),
            _is_kept(),
        )
        async with get_relational_engine().get_async_session() as session:
            if value is None:
                result = await session.execute(delete(McpLogin).where(*is_expected))
                await session.commit()
                return result.rowcount == 1
            now = datetime.now(timezone.utc)
            values = {
                "digest": _digest(value),
                "locked": lock(value),
                "expires_at": None if ttl is None else now + timedelta(seconds=ttl),
            }
            if expected is not None:
                result = await session.execute(
                    update(McpLogin).where(*is_expected).values(**values)
                )
                await session.commit()
                return result.rowcount == 1
            await session.execute(delete(McpLogin).where(McpLogin.expires_at <= now))
            session.add(McpLogin(key=str(key), **values))
            try:
                await session.commit()
            except IntegrityError:
                return False
            return True


def _is_kept():
    return McpLogin.expires_at.is_(None) | (McpLogin.expires_at > datetime.now(timezone.utc))


def _app() -> OAuthApp:
    base = get_api_address()
    if base is None:
        raise CogneeConfigurationError(
            message="The server does not know its address: set LOGIN_REDIRECT_URI and LOGIN_UI_URL.",
            name="AddressMissingError",
        )
    return OAuthApp(
        "cognee",
        store=_Store(),
        redirect_uri=f"{base}{CALLBACK_PATH}/{{issuer_hash}}",
        http_client_factory=public_client,
    )


def _auth(login: Login):
    return _app().auth(login.address, user_id=login.user, account=login.name)


def _to_source_error(error: OAuthError) -> McpSourceError:
    if isinstance(error, OAuthUnavailableError):
        return McpSourceError("no_answer", "The sign-in of the service does not answer.")
    if isinstance(error, PreRegistrationRequiredError | AuthorizationFailedError):
        return McpSourceError("refused", "The service does not let cognee sign in.")
    return McpSourceError("not_mcp", "The address offers no sign-in.")


async def start_login(login: Login, session_id: str, data: dict[str, Any]) -> str:
    """The page of the service to go to. ``data`` comes back from ``finish_login``.

    Raises:
        McpSourceError: If there is no way to sign in.
    """
    try:
        request = await _auth(login).start_authorization(
            session_id=session_id, data={**data, "login": login.to_json()}
        )
    except OAuthError as error:
        logger.info("No sign-in at %s: %s", login.address, error)
        raise _to_source_error(error) from error
    return request.url


class LoginRefusedError(Exception):
    """``data`` is what ``start_login`` was given, or None when this is nobody's sign-in."""

    def __init__(self, data: dict[str, Any] | None, by_person: bool):
        self.data, self.by_person = data, by_person
        super().__init__("The sign-in was not finished.")


async def finish_login(
    path: str, query: str, user: str, session_id: str
) -> tuple[Login, dict[str, Any], bool]:
    """Take what the service sent the browser back with. True when it was taken before.

    Raises:
        LoginRefusedError: If the person or the service refused, or it is not theirs.
    """
    try:
        result = await _app().finish_authorization(
            f"{get_api_address()}{path}?{query}", user_id=user, session_id=session_id
        )
    except OAuthError as error:
        logger.info("A sign-in was not finished: %s", error)
        data = getattr(error, "data", None)
        by_person = getattr(error, "reason", None) == "access_denied"
        raise LoginRefusedError(dict(data) if data else None, by_person) from error
    data = dict(result.data)
    return Login(**data.pop("login")), data, result.repeated


async def get_token(login: Login, rejected: str | None = None) -> str:
    """A token that counts, renewed where needed. ``rejected`` is one the service just refused.

    Raises:
        SignInEndedError: If somebody has to sign in again.
        McpSourceError: If the service does not answer.
    """
    try:
        return await _auth(login).get_access_token(rejected_token=rejected)
    except AuthorizationRequiredError as error:
        raise SignInEndedError() from error
    except OAuthError as error:
        raise _to_source_error(error) from error


async def end_login(login: Login) -> None:
    """Forget the tokens, and tell the service. Here it is over whatever the service answers."""
    try:
        await _auth(login).delete_tokens()
    except OAuthError:
        logger.exception("Could not end a sign-in at %s", login.address)
