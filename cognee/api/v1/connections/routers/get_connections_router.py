from typing import Annotated, Any, Literal
from urllib.parse import urlencode
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import Field, StringConstraints

from cognee.api.DTO import InDTO
from cognee.modules.users.api_key.exceptions import ApiKeyCreationError
from cognee.modules.users.authentication.mcp_login import (
    McpLoginError,
    create_login_code,
    get_mcp_login_config,
)
from cognee.modules.users.connections.connections import (
    end_connection,
    list_connections,
    list_everybodys_connections,
    rename_connection,
    set_connection_expiry,
)
from cognee.modules.users.connections.consent import allow_tool, get_consent, read_ticket
from cognee.modules.users.connections.credential import require_web_login
from cognee.modules.users.connections.methods import MethodSettings, set_connection_method
from cognee.modules.users.connections.requests import (
    ask_for_key,
    close_request,
    collect_key,
    decide_request,
)
from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.models import User

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
Access = Literal["read", "write"]


class TermsDTO(InDTO):
    access: Access
    days: int | None = Field(ge=1, description="Days until it ends; null for no expiry.")


class AskedKeyDTO(TermsDTO):
    name: Name
    team_id: UUID
    purpose: str | None = None


class ChangeDTO(InDTO):
    name: Name | None = None
    # Left out, the expiry stays. Null is no expiry.
    days: int | None = Field(None, ge=1)


class ApprovalDTO(TermsDTO):
    reason: str | None = None


class RejectionDTO(InDTO):
    reason: str | None = None


class MethodDTO(InDTO):
    on: bool
    needs_approval: bool


class TicketDTO(InDTO):
    ticket: str


class AllowedDTO(TicketDTO):
    team_id: UUID
    access: Access
    days: int = Field(ge=1)
    purpose: str | None = None


async def _get_person(user: User = Depends(get_authenticated_user)) -> User:
    """Whoever is signed in to the web UI. No key and no tool decides about connections."""
    require_web_login()
    return user


def _back_to_mcp_server(**answer: str) -> dict[str, str]:
    config = get_mcp_login_config()
    if config is None:
        raise HTTPException(status_code=404, detail="MCP_LOGIN_NOT_CONFIGURED")
    return {"state": "answered", "go_to": f"{config.redirect_uri}?{urlencode(answer)}"}


def _expired() -> HTTPException:
    return HTTPException(status_code=status.HTTP_410_GONE, detail="MCP_LOGIN_EXPIRED")


def get_connections_router() -> APIRouter:
    """The AI tools and programs that work as somebody. For a login of the web UI only."""
    router = APIRouter()

    @router.get("")
    async def get_connections(user: User = Depends(_get_person)) -> dict[str, Any]:
        """List the caller's connections: tools let in through the browser, and API keys.

        With them come their open and answered requests, the ways of connecting this server
        offers, their teams, the address of the MCP server (MCP_PUBLIC_URL, or null) and
        whether they administer the server.
        """
        return await list_connections(user)

    @router.post("/keys")
    async def ask_key(asked: AskedKeyDTO, user: User = Depends(_get_person)):
        """Make an API key for one team, or ask for it where an administrator approves keys.

        Returns the key, which is only in this response, or null when the request waits; then
        purpose is required. More than the caller may do in the team is a 400 with code
        too_wide, and 403 answers where keys are switched off.
        """
        try:
            key = await ask_for_key(
                user,
                name=asked.name,
                purpose=asked.purpose,
                tenant_id=asked.team_id,
                access=asked.access,
                days=asked.days,
            )
        except ApiKeyCreationError as error:
            raise HTTPException(status_code=409, detail="TOO_MANY_KEYS") from error
        return {"key": key}

    @router.get("/everybody")
    async def get_everybodys_connections(user: User = Depends(_get_person)):
        """List the connections of everybody and the open requests, for administrators."""
        return await list_everybodys_connections(user)

    @router.delete("/everybody/{connection_id}", status_code=status.HTTP_204_NO_CONTENT)
    async def end_anybodys_connection(connection_id: UUID, user: User = Depends(_get_person)):
        """End a connection of anybody, for administrators. The next request with it is refused."""
        await end_connection(connection_id, user, of_anybody=True)

    @router.post("/requests/{request_id}/key")
    async def collect(request_id: UUID, user: User = Depends(_get_person)):
        """Make the key of the caller's approved request. It is only in this response, once."""
        try:
            return {"key": await collect_key(request_id, user)}
        except ApiKeyCreationError as error:
            raise HTTPException(status_code=409, detail="TOO_MANY_KEYS") from error

    @router.delete("/requests/{request_id}", status_code=status.HTTP_204_NO_CONTENT)
    async def withdraw(request_id: UUID, user: User = Depends(_get_person)):
        """Take back an open request of the caller, or put an answered one away."""
        await close_request(request_id, user)

    @router.post("/requests/{request_id}/approve", status_code=status.HTTP_204_NO_CONTENT)
    async def approve(request_id: UUID, given: ApprovalDTO, user: User = Depends(_get_person)):
        """Approve a request as asked or with less, for administrators.

        More than was asked for is a 400 with code too_wide; a request that was decided or
        withdrawn already is a 409.
        """
        await decide_request(
            request_id, user, given=(given.access, given.days), reason=given.reason
        )

    @router.post("/requests/{request_id}/reject", status_code=status.HTTP_204_NO_CONTENT)
    async def reject(request_id: UUID, answer: RejectionDTO, user: User = Depends(_get_person)):
        """Reject a request, for administrators."""
        await decide_request(request_id, user, given=None, reason=answer.reason)

    @router.put("/methods/{method}", status_code=status.HTTP_204_NO_CONTENT)
    async def set_method(
        method: Literal["browser", "key"], settings: MethodDTO, user: User = Depends(_get_person)
    ):
        """Switch a way of connecting on or off, and whether each is approved first.

        For administrators. It counts for new connections; those there are stay.
        """
        await set_connection_method(method, MethodSettings(**settings.model_dump()), user)

    @router.post("/consent")
    async def show_consent(asked: TicketDTO, user: User = Depends(_get_person)):
        """What a tool that sent the browser here asks for. 410 when the login took too long."""
        try:
            return await get_consent(user, asked.ticket)
        except McpLoginError:
            raise _expired() from None

    @router.post("/consent/allow")
    async def allow(given: AllowedDTO, user: User = Depends(_get_person)):
        """Let the tool in with what the caller chose, which can be less than it asks for.

        Returns go_to, where the browser takes the answer, or the state "waiting" when an
        administrator approves tools; then purpose is required.
        """
        try:
            asking, grant = await allow_tool(
                user,
                given.ticket,
                tenant_id=given.team_id,
                access=given.access,
                days=given.days,
                purpose=given.purpose,
            )
        except McpLoginError:
            raise _expired() from None
        if grant is None:
            return {"state": "waiting", "go_to": None}
        code = create_login_code(user.id, asking.code_challenge, grant)
        return _back_to_mcp_server(code=code, state=asking.state)

    @router.post("/consent/refuse")
    async def refuse(asked: TicketDTO, user: User = Depends(_get_person)):
        """Tell the tool no. Returns go_to, where the browser takes the answer."""
        try:
            asking = read_ticket(asked.ticket)
        except McpLoginError:
            raise _expired() from None
        return _back_to_mcp_server(error="access_denied", state=asking.state)

    # Last: the paths above are no ids.
    @router.patch("/{connection_id}", status_code=status.HTTP_204_NO_CONTENT)
    async def change(connection_id: UUID, changes: ChangeDTO, user: User = Depends(_get_person)):
        """Rename a connection of the caller, or let it end the given days from now.

        Where an administrator approves connections, a longer life is a 400 with code too_wide.
        """
        if "days" in changes.model_fields_set:
            await set_connection_expiry(connection_id, changes.days, user)
        if changes.name is not None:
            await rename_connection(connection_id, changes.name, user)

    @router.delete("/{connection_id}", status_code=status.HTTP_204_NO_CONTENT)
    async def end(connection_id: UUID, user: User = Depends(_get_person)):
        """End a connection of the caller. The next request made with it is refused."""
        await end_connection(connection_id, user)

    return router
