from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import Column, DateTime, ForeignKey, String, Text, Uuid

from cognee.infrastructure.databases.relational import Base


class McpConnection(Base):
    """An AI tool that somebody let in through the browser. Their web logins are not here.

    An API key is the other way in; what it may do is kept with the key (``UserApiKey``).
    """

    __tablename__ = "mcp_connections"

    id = Column(Uuid, primary_key=True, default=uuid4)
    user_id = Column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    # What the tool calls itself, and what the person calls the connection.
    tool = Column(Text, nullable=False)
    name = Column(Text, nullable=False)
    tenant_id = Column(Uuid, ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False)
    # "read" or "write", within what the person may do in the team.
    access = Column(String(8), nullable=False)
    # Of the token the MCP server renews its access tokens with, as in UserRefreshToken.
    token_hash = Column(String, nullable=False, unique=True)
    password_fingerprint = Column(String, nullable=False)
    created_at = Column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    # NULL when it does not expire.
    expires_at = Column(DateTime(timezone=True), nullable=True)
    last_used_at = Column(DateTime(timezone=True), nullable=True)
