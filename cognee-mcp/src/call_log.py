"""Tool calls in the API's call log (API mode).

One tool call is one row there. The API records the requests that search, write, share or
delete by itself, and marks its answer. ``CallLogMiddleware`` reports the tool calls that made no
such request: plain reads, and calls that ended before they reached the API. What a tool was
asked and what it answered is not sent.

Direct mode has no API and no call log.
"""

import time
from collections.abc import Callable
from contextvars import ContextVar
from dataclasses import dataclass, field
from uuid import UUID, uuid4

import httpx
from fastmcp.exceptions import NotFoundError
from fastmcp.server.middleware import Middleware
from fastmcp.tools.base import ToolResult

from cognee.infrastructure.background_tasks import start_detached_background_task

try:
    from .server_utils import parse_csv_list
except ImportError:
    from server_utils import parse_csv_list

# The proxy tool of the search transform: the tool it calls has the row.
PROXY_TOOL = "call_tool"


@dataclass
class ToolCall:
    tool: str
    id: str = field(default_factory=lambda: str(uuid4()))
    # The API has the row, or a background task of this call will make the request for it.
    logged: bool = False


_tool_call: ContextVar[ToolCall | None] = ContextVar("cognee_mcp_tool_call", default=None)


async def label_request(request: httpx.Request) -> None:
    """Tell the API which tool call a request belongs to (httpx request hook)."""
    call = _tool_call.get()
    request.headers["X-Cognee-Client"] = "mcp"
    if call is not None:
        request.headers["X-Cognee-Tool"] = call.tool
        request.headers["X-Cognee-Call-Id"] = call.id


async def note_logged(response: httpx.Response) -> None:
    """Remember that the API recorded a request of this tool call (httpx response hook)."""
    call = _tool_call.get()
    if call is not None and "X-Cognee-Call-Logged" in response.headers:
        call.logged = True


def leave_to_background() -> None:
    """The current tool call answers now and makes its request later, which the API records."""
    call = _tool_call.get()
    if call is not None:
        call.logged = True


class ErrorMiddleware(Middleware):
    """Mark the answer of a failed tool as an error, so that a client need not read its text.

    Not for ``recall``: what a refused or failed search answers is still to be decided.
    """

    async def on_call_tool(self, context, call_next):
        result = await call_next(context)
        if context.message.name != "recall" and not result.is_error and _failed(result):
            return ToolResult(content=result.content, meta=result.meta, is_error=True)
        return result


def _failed(result) -> bool:
    """Whether a tool answered with an error: the tools say so in their text."""
    if getattr(result, "is_error", False):
        return True
    content = getattr(result, "content", None) or []
    return bool(content) and str(getattr(content[0], "text", "")).startswith(("Error:", "❌"))


def _dataset_ids(arguments: dict) -> list[str]:
    """The datasets a call names by UUID."""
    values = [arguments.get("dataset_id"), *(parse_csv_list(arguments.get("dataset_ids")) or [])]
    ids = []
    for value in values:
        try:
            ids.append(str(UUID(str(value).strip())))
        except ValueError:
            continue
    return ids


class CallLogMiddleware(Middleware):
    """Report the tool calls the API does not record itself. Added after ``CallerMiddleware``.

    ``get_client`` returns the client of the API, or None in direct mode.
    """

    def __init__(self, get_client: Callable) -> None:
        self._get_client = get_client

    async def on_call_tool(self, context, call_next):
        client = self._get_client()
        if client is None or context.message.name == PROXY_TOOL:
            return await call_next(context)
        call = ToolCall(context.message.name)
        reset_token = _tool_call.set(call)
        started = time.monotonic()
        success = False
        try:
            result = await call_next(context)
            success = not _failed(result)
            return result
        except NotFoundError:
            # Not a tool of this server, so its name is free text.
            call.logged = True
            raise
        finally:
            _tool_call.reset(reset_token)
            if not call.logged:
                start_detached_background_task(
                    client.report_tool_call(
                        tool=call.tool,
                        success=success,
                        duration_ms=round((time.monotonic() - started) * 1000),
                        dataset_ids=_dataset_ids(context.message.arguments or {}),
                    )
                )
