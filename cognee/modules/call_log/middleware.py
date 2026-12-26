"""Records the requests of ``actions.ACTIONS`` once they are answered."""

import re
import time
from uuid import UUID

from starlette.datastructures import MutableHeaders
from starlette.requests import Request
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from cognee.infrastructure.background_tasks import start_detached_background_task
from cognee.shared.logging_utils import current_call_id

from .actions import MEMBER_ACTIONS, SHARE_ACTIONS, find_action
from .current_call import CallProblem, CurrentCall, current_call, request_source
from .methods import record_call

# Set by the MCP server on its requests. They label the row; they never keep a request out.
CLIENT_HEADER = "X-Cognee-Client"
TOOL_HEADER = "X-Cognee-Tool"
# The same value on the requests that belong together, such as the two grants of "can edit".
CALL_ID_HEADER = "X-Cognee-Call-Id"
# On the answer: this request has a row, so the MCP server reports no second one.
LOGGED_HEADER = "X-Cognee-Call-Logged"

_TOOL_NAME = re.compile(r"[a-z][a-z0-9_]{0,63}")


def _source(request: Request) -> str:
    if request.headers.get(CLIENT_HEADER) == "mcp":
        return "mcp"
    # Only a browser signs in with the cookie; everything else sends a header.
    if "authorization" in request.headers or "x-api-key" in request.headers:
        return "api"
    return "web" if request.cookies else "api"


def _problem(status: int, answered: bool, noted: CallProblem | None) -> CallProblem | None:
    """Why the call failed, or None if it did not."""
    if answered and status < 400:
        return None
    # Many routes answer whatever went wrong with a 4xx of their own.
    if noted is not None and status not in (401, 403, 404):
        return noted
    known: dict[int, CallProblem] = {
        401: "notAllowed",
        403: "notAllowed",
        404: "notFound",
        408: "tookTooLong",
        429: "tooMuch",
        504: "tookTooLong",
    }
    return known.get(status, "badRequest" if 400 <= status < 500 else "serverFailed")


class CallLogMiddleware:
    """A plain ASGI middleware, so that a streamed answer counts until its end.

    The row is written in the background, after the answer.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        request = Request(scope)
        source = _source(request)
        source_token = request_source.set(source)
        try:
            found = find_action(scope["method"], scope["path"])
            if found is None:
                await self.app(scope, receive, send)
            else:
                await self._record(request, source, *found, receive, send)
        finally:
            request_source.reset(source_token)

    async def _record(
        self,
        request: Request,
        source: str,
        action: str,
        ids: dict[str, UUID],
        receive: Receive,
        send: Send,
    ) -> None:
        scope = request.scope
        call = CurrentCall()
        if "dataset_id" in ids:
            call.dataset_ids[ids["dataset_id"]] = None
        # The role of a role's member is not in the path; the person is the target.
        call.target_id = next(
            (ids[name] for name in ("principal_id", "user_id", "role_id", "id") if name in ids),
            None,
        )
        started = time.monotonic()
        status = 500
        ended = None

        async def send_and_note(message: Message) -> None:
            nonlocal status, ended
            if message["type"] == "http.response.start":
                status = message["status"]
                if getattr(request.state, "user", None) is not None:
                    MutableHeaders(scope=message)[LOGGED_HEADER] = "1"
            await send(message)
            if message["type"] == "http.response.body" and not message.get("more_body"):
                ended = time.monotonic()

        token, id_token = current_call.set(call), current_call_id.set(str(call.id))
        try:
            await self.app(scope, receive, send_and_note)
        finally:
            current_call.reset(token)
            current_call_id.reset(id_token)
            # Set by get_authenticated_user. A request nobody signed in for has no row.
            user = getattr(request.state, "user", None)
            if user is not None:
                problem = _problem(status, ended is not None, call.problem)
                success = problem is None
                tenant_id: UUID | None = user.tenant_id
                # A refused change of another team's members stays out of that team's log.
                if action in MEMBER_ACTIONS | SHARE_ACTIONS and success:
                    tenant_id = ids.get("tenant_id") or call.tenant_id or tenant_id
                tool = request.headers.get(TOOL_HEADER, "")
                start_detached_background_task(
                    record_call(
                        id_=call.id,
                        user_id=user.id,
                        connection_id=getattr(request.state, "connection_id", None),
                        tenant_id=tenant_id,
                        source=source,
                        action=action,
                        tool=tool if _TOOL_NAME.fullmatch(tool) else None,
                        dataset_ids=list(call.dataset_ids),
                        target=call.target,
                        # Naming the target of a refused call would tell who an id belongs to.
                        target_id=call.target_id if success else None,
                        problem=problem,
                        duration_ms=round(((ended or time.monotonic()) - started) * 1000),
                        call_id=(
                            request.headers.get(CALL_ID_HEADER) if action in SHARE_ACTIONS else None
                        ),
                    )
                )
