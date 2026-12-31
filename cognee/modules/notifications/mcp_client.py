"""Calling the tools of an MCP server over streamable HTTP.

Only listing the tools and calling one, for notifications and for data sources. Of the ``mcp``
package the API server uses only the sign-in (``integrations/mcp/login.py``).
"""

import ipaddress
import json
import socket
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager, contextmanager
from itertools import count
from typing import Any
from urllib.parse import urlsplit

import httpx

from cognee.tasks.web_scraper.ssrf_protection import _resolve_host_ips, is_blocked_ip
from cognee.version import get_cognee_version

from .errors import NotMcpError, SendingError

_PROTOCOL = "2025-06-18"
_TIMEOUT_SECONDS = 20


async def get_public_ip(address: str) -> str:
    """The address to connect to, so that the name cannot lead elsewhere after the check.

    Raises:
        SendingError: If the host is unknown, or inside the network of the server.
    """
    host = httpx.URL(address).host
    try:
        addresses = await _resolve_host_ips(host)
    except (socket.gaierror, UnicodeError) as error:
        raise SendingError("no_answer", f"There is no host {host}.") from error
    if not addresses:
        raise SendingError("no_answer", f"There is no host {host}.")
    if any(is_blocked_ip(one) for one in addresses):
        raise SendingError(
            "address_refused",
            "This address is inside the network of the server. Only a server administrator can "
            "register it.",
        )
    return str(addresses[0])


def check_address(address: str) -> None:
    """Raises SendingError when it is no address of a web server."""
    parts = urlsplit(address)
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.username:
        raise SendingError("address_refused", "The address starts with https:// or http://.")


@contextmanager
def _as_sending_errors() -> Iterator[None]:
    try:
        yield
    except (httpx.HTTPError, httpx.InvalidURL) as error:
        raise SendingError("no_answer", "The MCP server does not answer.") from error
    except (KeyError, TypeError, AttributeError, ValueError) as error:
        raise NotMcpError() from error


class McpSession:
    """One conversation with an MCP server. Open it with ``open_session``."""

    def __init__(self, client: httpx.AsyncClient, url: httpx.URL, options: dict[str, Any]):
        self._client, self._url, self._options = client, url, options
        self._ids = count(1)
        self.headers: dict[str, str] = {}
        self._tools: list[dict[str, Any]] | None = None
        # What the server says of its icons, as it says it.
        self.icons: Any = None

    async def _post(self, message: dict[str, Any], answer_to: int | None) -> dict[str, Any]:
        async with self._client.stream(
            "POST",
            self._url,
            json=message,
            headers={
                **self._options["headers"],
                **self.headers,
                "Accept": "application/json, text/event-stream",
            },
            extensions=self._options["extensions"],
        ) as response:
            if response.status_code in (401, 403):
                raise SendingError("wrong_credential", "The MCP server refused the token.")
            if response.status_code in (404, 405) and "Mcp-Session-Id" not in self.headers:
                raise NotMcpError()
            if not response.is_success:
                raise SendingError(
                    "no_answer", f"The MCP server answered with status {response.status_code}."
                )
            if session_id := response.headers.get("mcp-session-id"):
                self.headers["Mcp-Session-Id"] = session_id
            if answer_to is None:
                return {}
            if response.headers.get("content-type", "").startswith("text/event-stream"):
                async for event in _read_events(response):
                    if event.get("id") == answer_to:
                        return event
                raise SendingError("no_answer", "The MCP server ended without an answer.")
            return json.loads(await response.aread())

    async def request(self, method: str, params: dict[str, Any]) -> dict[str, Any]:
        id_ = next(self._ids)
        message = {"jsonrpc": "2.0", "id": id_, "method": method, "params": params}
        with _as_sending_errors():
            answer = await self._post(message, id_)
            if "error" in answer:
                raise SendingError("tool_failed", str(answer["error"].get("message", "")))
            return answer["result"]

    async def start(self) -> None:
        result = await self.request(
            "initialize",
            {
                "protocolVersion": _PROTOCOL,
                "capabilities": {},
                "clientInfo": {"name": "cognee", "version": get_cognee_version()},
            },
        )
        self.headers["MCP-Protocol-Version"] = result["protocolVersion"]
        self.icons = (result.get("serverInfo") or {}).get("icons")
        await self._post({"jsonrpc": "2.0", "method": "notifications/initialized"}, None)

    async def end(self) -> None:
        """Tell the server that it can forget the session. It may not support that."""
        if "Mcp-Session-Id" in self.headers:
            await self._client.delete(
                self._url,
                headers={**self._options["headers"], **self.headers},
                extensions=self._options["extensions"],
            )

    async def list_tools(self) -> list[dict[str, Any]]:
        """Those at the beginning of the session, which asks for them once."""
        if self._tools is None:
            self._tools = await self._read_tools()
        return self._tools

    async def _read_tools(self) -> list[dict[str, Any]]:
        tools: list[dict[str, Any]] = []
        params: dict[str, Any] = {}
        while True:
            page = await self.request("tools/list", params)
            tools += page["tools"]
            if not page.get("nextCursor"):
                return tools
            params = {"cursor": page["nextCursor"]}

    async def call_tool(self, name: str, arguments: dict[str, Any]) -> Any:
        """What the tool gave back: its structured answer, else its text, read as JSON if it is.

        Raises:
            SendingError: If there is no such tool, or it failed.
        """
        tool = next((one for one in await self.list_tools() if one["name"] == name), None)
        if tool is None:
            raise SendingError("tool_failed", f"The MCP server has no tool {name} any more.")
        result = await self.request(
            "tools/call",
            {"name": name, "arguments": _with_types(arguments, tool.get("inputSchema") or {})},
        )
        texts = [one["text"] for one in result.get("content", []) if one.get("type") == "text"]
        if result.get("isError"):
            raise SendingError("tool_failed", "\n".join(texts) or f"The tool {name} failed.")
        if result.get("structuredContent") is not None:
            return result["structuredContent"]
        parsed = [_parse(text) for text in texts]
        return parsed[0] if len(parsed) == 1 else parsed


async def _read_events(response: httpx.Response) -> AsyncIterator[dict[str, Any]]:
    data: list[str] = []
    async for line in response.aiter_lines():
        if line.startswith("data:"):
            data.append(line[5:].removeprefix(" "))
        elif not line and data:
            event, data = _parse("\n".join(data)), []
            if isinstance(event, dict):
                yield event


def _parse(text: str) -> Any:
    """JSON where it has parts, else the text: a text that is a mere number stays one."""
    try:
        parsed = json.loads(text)
    except ValueError:
        parsed = None
    return parsed if isinstance(parsed, dict | list) else {"text": text}


def _with_types(arguments: dict[str, Any], schema: dict[str, Any]) -> dict[str, Any]:
    """What was typed or filled in is text, and a tool may want a number or a list."""
    properties = schema.get("properties") or {}
    typed: dict[str, Any] = {}
    for name, value in arguments.items():
        wanted = properties.get(name) or {}
        kinds = {wanted.get("type"), *(one.get("type") for one in wanted.get("anyOf") or [])}
        if not isinstance(value, str) or "string" in kinds or kinds == {None}:
            typed[name] = value
            continue
        try:
            parsed = json.loads(value)
        except ValueError:
            parsed = value
        if "array" in kinds and not isinstance(parsed, list):
            parsed = [parsed]
        typed[name] = parsed
    return typed


@asynccontextmanager
async def open_session(
    address: str, credential: str | None, *, public_only: bool
) -> AsyncIterator[McpSession]:
    """Talk to the MCP server at ``address``.

    ``public_only`` keeps to addresses on the internet, for what somebody registered who is no
    server administrator.

    Raises:
        SendingError: Also for what goes wrong later, while the session is open.
    """
    check_address(address)
    url = httpx.URL(address)
    options: dict[str, Any] = {"headers": {}, "extensions": {}}
    if credential:
        options["headers"]["Authorization"] = f"Bearer {credential}"
    if public_only:
        ip = await get_public_ip(address)
        options["headers"]["Host"] = url.netloc.decode()
        # The certificate is checked for the name, though the connection is to the address.
        if not _is_ip(url.host):
            options["extensions"]["sni_hostname"] = url.host
        url = url.copy_with(host=ip)
    with _as_sending_errors():
        # Nothing is followed to another address, which nobody has checked.
        async with httpx.AsyncClient(timeout=_TIMEOUT_SECONDS, follow_redirects=False) as client:
            session = McpSession(client, url, options)
            await session.start()
            yield session
            await session.end()


def _is_ip(host: str) -> bool:
    try:
        ipaddress.ip_address(host)
    except ValueError:
        return False
    return True
