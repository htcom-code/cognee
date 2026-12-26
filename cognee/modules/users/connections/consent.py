"""The page on which somebody lets an AI tool in, between the login and the MCP server.

The MCP server says which tool asks and where its answer goes, in a statement signed with the
secret it shares with this API: the browser carries it, so nobody else can put another name on
that page. What the person allowed goes back in the login code (``mcp_login.py``).
"""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from ipaddress import ip_address
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID, uuid4

import jwt

from cognee.modules.users.authentication.get_auth_secret import get_auth_secret
from cognee.modules.users.authentication.mcp_login import MCP_CLIENT_ID, McpLoginError
from cognee.modules.users.models import User

from .browser import ToolGrant
from .connections import get_teams
from .methods import MethodRefusedError, get_connection_methods
from .requests import (
    TooWideError,
    add_request,
    get_approved_tool,
    is_within,
    require_team_terms,
)

_STATEMENT_AUDIENCE = "cognee:mcp-tool"
_TICKET_AUDIENCE = "cognee:mcp-consent"
# As long as the MCP server keeps a login it started.
_TICKET_LIFETIME = timedelta(minutes=15)
# What the page starts with, and the most a tool gets when it asks.
_ASKED_ACCESS, _ASKED_DAYS = "write", 90


@dataclass(frozen=True)
class AskingTool:
    tool: str
    # The host that gets the answer. None for a program on the person's computer.
    returns_to: str | None
    # Of the MCP server's own request, which the answer goes back to.
    state: str
    code_challenge: str


def _host_of(redirect_uri: str) -> str | None:
    """A program on the person's computer listens on a loopback address, or has its own scheme."""
    address = urlsplit(redirect_uri)
    if address.scheme not in ("http", "https"):
        return None
    host = address.hostname or ""
    try:
        is_local = ip_address(host).is_loopback
    except ValueError:
        is_local = host == "localhost"
    return None if is_local else address.netloc


def read_statement(statement: str, client_secret: str, state: str, code_challenge: str):
    """What the MCP server says about the tool.

    Raises:
        McpLoginError: It did not sign this, not for this login, or too long ago.
    """
    try:
        data = jwt.decode(
            statement,
            client_secret,
            algorithms=["HS256"],
            audience=_STATEMENT_AUDIENCE,
            issuer=MCP_CLIENT_ID,
            options={"require": ["exp", "state", "tool", "redirect_uri"]},
        )
    except jwt.PyJWTError:
        raise McpLoginError("invalid_request") from None
    if data["state"] != state:
        raise McpLoginError("invalid_request")
    return AskingTool(data["tool"], _host_of(data["redirect_uri"]), state, code_challenge)


def create_ticket(asking: AskingTool) -> str:
    """What the browser takes to the page, and the page back to this API. It is no secret."""
    return jwt.encode(
        {
            "aud": _TICKET_AUDIENCE,
            "exp": datetime.now(timezone.utc) + _TICKET_LIFETIME,
            "tool": asking.tool,
            "returns_to": asking.returns_to,
            "state": asking.state,
            "code_challenge": asking.code_challenge,
        },
        get_auth_secret("FASTAPI_USERS_JWT_SECRET"),
        algorithm="HS256",
    )


def read_ticket(ticket: str) -> AskingTool:
    """Raises McpLoginError when it is not ours, or its time is over."""
    try:
        data = jwt.decode(
            ticket,
            get_auth_secret("FASTAPI_USERS_JWT_SECRET"),
            algorithms=["HS256"],
            audience=_TICKET_AUDIENCE,
        )
    except jwt.PyJWTError:
        raise McpLoginError("invalid_request") from None
    return AskingTool(data["tool"], data["returns_to"], data["state"], data["code_challenge"])


async def _get_offer(user: User, asking: AskingTool) -> dict[str, Any]:
    settings = (await get_connection_methods()).browser
    if not settings.on:
        raise MethodRefusedError("browser", settings)
    offer: dict[str, Any] = {
        "tool": asking.tool,
        "returns_to": asking.returns_to,
        "access": _ASKED_ACCESS,
        "days": _ASKED_DAYS,
        "teams": await get_teams(user),
        "needs_approval": settings.needs_approval,
        "approval_id": None,
    }
    approved = (
        await get_approved_tool(user, asking.tool, asking.returns_to)
        if settings.needs_approval
        else None
    )
    if approved is not None:
        team = str(approved.tenant_id)
        offer |= {
            "access": approved.given_access,
            "days": approved.given_days,
            "teams": [one for one in offer["teams"] if one["id"] == team],
            "needs_approval": False,
            "approval_id": approved.id,
        }
    return offer


async def get_consent(user: User, ticket: str) -> dict[str, Any]:
    """What the page shows.

    Raises:
        McpLoginError: The ticket is not ours, or its time is over.
        MethodRefusedError: AI tools are not let in through the browser here.
    """
    offer = await _get_offer(user, read_ticket(ticket))
    del offer["approval_id"]
    return offer


async def allow_tool(
    user: User, ticket: str, *, tenant_id: UUID, access: str, days: int, purpose: str | None
) -> tuple[AskingTool, ToolGrant | None]:
    """What the person let the tool have, or None when an administrator is asked first.

    Raises:
        McpLoginError, MethodRefusedError: As ``get_consent``.
        EntityNotFoundError: If the person is not in the team.
        TooWideError: If it is more than the page offered, or than they may do.
    """
    asking = read_ticket(ticket)
    offer = await _get_offer(user, asking)
    if str(tenant_id) not in {team["id"] for team in offer["teams"]} or not is_within(
        access, days, offer["access"], offer["days"]
    ):
        raise TooWideError()
    await require_team_terms(user, tenant_id, access)
    if offer["needs_approval"]:
        await add_request(
            user,
            method="browser",
            name=asking.tool,
            purpose=purpose,
            tenant_id=tenant_id,
            access=access,
            days=days,
            returns_to=asking.returns_to,
        )
        return asking, None
    return asking, ToolGrant(uuid4(), asking.tool, tenant_id, access, days, offer["approval_id"])
