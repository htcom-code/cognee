"""Connections of AI tools that somebody let in through the browser.

The MCP server holds a token for each and exchanges it for access tokens (``mcp_login.py``).
Those carry the id of the connection and are checked against its row on every request, so ending
it stops the tool at once.
"""

import hmac
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.approval.access import may_sign_in
from cognee.modules.users.approval.errors import RequestConflictError
from cognee.modules.users.authentication.refresh_token import fingerprint_password, hash_token
from cognee.modules.users.models import McpConnection, User

from .credential import Credential, as_utc, current_credential, is_past
from .requests import change_state, end_after, record_connection, require_team_terms

# As for API keys: one write per connection and interval is enough to say when it was used.
_LAST_USED_INTERVAL = timedelta(minutes=5)


@dataclass(frozen=True)
class ToolGrant:
    """What somebody allowed a tool, on its way to the MCP server and back."""

    # Of the connection to be, so that one grant makes one.
    id: UUID
    tool: str
    tenant_id: UUID
    access: str
    days: int | None
    # The request it was approved with, if that was needed.
    approval_id: UUID | None = None


async def create_mcp_connection(user: User, grant: ToolGrant) -> str:
    """Make what the person allowed, and return the token that only the MCP server gets.

    Raises:
        RequestConflictError: If the grant, or the approval behind it, was used already.
        EntityNotFoundError, TooWideError: If the person may not have it any more.
    """
    await require_team_terms(user, grant.tenant_id, grant.access)
    token = secrets.token_urlsafe(32)
    connection = McpConnection(
        id=grant.id,
        user_id=user.id,
        tool=grant.tool,
        name=grant.tool,
        tenant_id=grant.tenant_id,
        access=grant.access,
        token_hash=hash_token(token),
        password_fingerprint=fingerprint_password(user.hashed_password),
        expires_at=end_after(grant.days),
    )
    async with get_relational_engine().get_async_session() as session:
        if grant.approval_id is not None:
            await change_state(session, grant.approval_id, ("approved",), state="closed")
        session.add(connection)
        try:
            await session.flush()
        except IntegrityError as error:
            raise RequestConflictError("This login made its connection already.") from error
        await record_connection(
            session,
            "connection_made",
            user,
            user,
            grant.tenant_id,
            grant.tool,
            grant.access,
            names={"tool": grant.tool},
        )
        await session.commit()
    return token


def works_for(connection: McpConnection, user: User) -> bool:
    """Not past its end, and made under the password the person still has."""
    return not is_past(connection.expires_at) and hmac.compare_digest(
        connection.password_fingerprint, fingerprint_password(user.hashed_password)
    )


async def redeem_connection_token(token: str) -> tuple[User, UUID] | None:
    """The person and the connection a token stands for, or None when it has ended."""
    async with get_relational_engine().get_async_session() as session:
        connection = await session.scalar(
            select(McpConnection).where(McpConnection.token_hash == hash_token(token))
        )
        if connection is None:
            return None
        user = await session.scalar(select(User).where(User.id == connection.user_id))
        if user is None or not may_sign_in(user) or not works_for(connection, user):
            return None
        return user, connection.id


async def accept_connection(connection_id: UUID, user_id: UUID) -> bool:
    """Whether an access token's connection still stands. The request then works within it."""
    now = datetime.now(timezone.utc)
    async with get_relational_engine().get_async_session() as session:
        connection = await session.get(McpConnection, connection_id)
        if connection is None or connection.user_id != user_id or is_past(connection.expires_at):
            return False
        current_credential.set(
            Credential(connection.id, user_id, connection.tenant_id, connection.access)
        )
        last_used = connection.last_used_at
        if last_used is None or as_utc(last_used) + _LAST_USED_INTERVAL <= now:
            await session.execute(
                update(McpConnection)
                .where(McpConnection.id == connection_id)
                .values(last_used_at=now)
            )
            await session.commit()
    return True
