from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import JSON, Boolean, Column, DateTime, Index, Integer, String, Uuid

from cognee.infrastructure.databases.relational import Base


class CallLog(Base):
    """One call. Ids are kept without foreign keys: a row outlives what it names."""

    __tablename__ = "call_logs"
    __table_args__ = (
        Index("ix_call_logs_user_created_at", "user_id", "created_at"),
        Index("ix_call_logs_tenant_created_at", "tenant_id", "created_at"),
        Index("ix_call_logs_created_at", "created_at"),
        Index("ix_call_logs_connection_created_at", "connection_id", "created_at"),
    )

    id = Column(Uuid, primary_key=True, default=uuid4)
    created_at = Column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    user_id = Column(Uuid, nullable=False)
    # The team the user was working in, or the one whose members the call changed.
    tenant_id = Column(Uuid, nullable=True)
    # "web", "mcp" or "api". What the client says of itself: a label, not a proof.
    source = Column(String(8), nullable=False)
    action = Column(String(64), nullable=False)
    # The API key or the connection of an AI tool it was made with. NULL for a web login.
    connection_id = Column(Uuid, nullable=True)
    # The MCP tool, as the MCP server names it.
    tool = Column(String(64), nullable=True)
    dataset_ids = Column(JSON, nullable=False, default=list)
    # Whom a share or a change of members was about: a team, a role or an e-mail address.
    target = Column(String, nullable=True)
    success = Column(Boolean, nullable=False)
    # Why it failed, as current_call.CallProblem. NULL on a failed row from before it was kept.
    problem = Column(String(16), nullable=True)
    duration_ms = Column(Integer, nullable=False)
    # Set where one call takes several requests (see ``record_call``).
    merge_key = Column(String(64), nullable=True, unique=True)
