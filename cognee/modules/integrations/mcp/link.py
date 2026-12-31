"""Calling the tools of an MCP server with an account."""

from contextlib import AsyncExitStack
from typing import Any, Protocol

from typing_extensions import Self

from cognee.modules.integrations.outbound import require_outbound_http
from cognee.modules.notifications.errors import SendingError
from cognee.modules.notifications.mcp_client import McpSession, open_session
from cognee.shared.logging_utils import get_logger

from .errors import McpSourceError, SignInEndedError, to_source_error

logger = get_logger("mcp_link")


class Account(Protocol):
    async def get_token(self, rejected: str | None = None) -> str | None:
        """``rejected`` is one that was just refused. Raises SignInEndedError if none is left."""


class NoAccount:
    async def get_token(self, rejected: str | None = None) -> str | None:
        return None


class KeyAccount:
    def __init__(self, key: str):
        self._key = key

    async def get_token(self, rejected: str | None = None) -> str | None:
        if rejected is not None:
            raise SignInEndedError("wrong_key")
        return self._key


class BrowserAccount:
    def __init__(self, login: dict[str, str]):
        self._login = login

    async def get_token(self, rejected: str | None = None) -> str | None:
        from .login import Login, get_token

        return await get_token(Login(**self._login), rejected)


class McpLink:
    """``async with McpLink(address, account) as link``. Raises McpSourceError throughout."""

    def __init__(self, address: str, account: Account):
        self._address, self._account = address, account
        self._token: str | None = None
        self._session: McpSession | None = None
        self._stack = AsyncExitStack()

    async def __aenter__(self) -> Self:
        require_outbound_http("MCP")
        self._token = await self._account.get_token()
        try:
            await self._with_token(self._open)
        except SendingError as error:
            raise to_source_error(error) from error
        return self

    async def __aexit__(self, *_exc: object) -> None:
        await self._close()

    async def _open(self) -> None:
        self._session = await self._stack.enter_async_context(
            open_session(self._address, self._token, public_only=True)
        )

    async def _close(self) -> None:
        stack, self._stack, self._session = self._stack, AsyncExitStack(), None
        try:
            await stack.aclose()
        except SendingError:
            logger.info("%s did not take the end of a session", self._address)

    async def _with_token(self, action) -> Any:
        """Once more with a new token when the service refuses this one: then it did nothing."""
        try:
            return await action()
        except SendingError as error:
            if error.error_code != "wrong_credential":
                raise
        # Without an account there is nothing to renew: the server wants a sign-in.
        if self._token is None:
            raise McpSourceError("refused", "The MCP server wants a sign-in.")
        self._token = await self._account.get_token(rejected=self._token)
        await self._close()
        await self._open()
        return None if action == self._open else await action()

    async def list_tools(self) -> list[dict[str, Any]]:
        """As the server describes them."""
        return await self._do(lambda: self._session.list_tools())

    @property
    def icons(self) -> Any:
        """What the server says of its icons, see ``icons.py``."""
        return self._session.icons

    async def call(self, tool: str, arguments: dict[str, Any]) -> Any:
        """What the tool gave back, see ``McpSession.call_tool``."""
        return await self._do(lambda: self._session.call_tool(tool, arguments))

    async def _do(self, action) -> Any:
        try:
            return await self._with_token(action)
        except SendingError as error:
            raise to_source_error(error) from error
