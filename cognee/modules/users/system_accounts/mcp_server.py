"""Tell a request of our MCP server from one that only says so.

``X-Cognee-Client: mcp`` is a label anybody can send. With ``MCP_SERVER_SECRET`` set to the same
value at both, the MCP server proves itself by sending it, and the key of a system account
without ``api_access`` is accepted on such a request only. So the key alone opens nothing here.
Whoever has the secret too can still call the API like the MCP server does.
"""

import hmac
import os
from contextvars import ContextVar

from starlette.datastructures import Headers
from starlette.types import ASGIApp, Receive, Scope, Send

MCP_ONLY = "This system account works through the MCP server only."
SECRET_HEADER = "X-Cognee-Mcp-Secret"

# None outside of an API request, as in the MCP server's direct mode.
from_mcp_server: ContextVar[bool | None] = ContextVar("cognee_from_mcp_server", default=None)


def get_mcp_server_secret() -> str:
    return os.getenv("MCP_SERVER_SECRET", "").strip()


def _proves_itself(headers: Headers) -> bool:
    secret = get_mcp_server_secret()
    sent = headers.get(SECRET_HEADER, "")
    return bool(secret) and hmac.compare_digest(sent.encode(), secret.encode())


class McpServerMiddleware:
    """Sets ``from_mcp_server`` before anything asks who the caller is."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] in ("http", "websocket"):
            from_mcp_server.set(_proves_itself(Headers(scope=scope)))
        await self.app(scope, receive, send)
