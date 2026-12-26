from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import Column, DateTime, ForeignKey, Integer, String, Text, Uuid

from cognee.infrastructure.databases.relational import Base


class ConnectionRequest(Base):
    """A connection somebody asks a server administrator for, where the method needs that."""

    __tablename__ = "connection_requests"

    id = Column(Uuid, primary_key=True, default=uuid4)
    user_id = Column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    tenant_id = Column(Uuid, ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False)
    # "browser" or "key".
    method = Column(String(8), nullable=False)
    name = Column(Text, nullable=False)
    # The host the tool gets its answer at, for "browser": an approval counts for that one only.
    # NULL for a program on the person's computer.
    returns_to = Column(Text, nullable=True)
    purpose = Column(Text, nullable=False)
    access = Column(String(8), nullable=False)
    # From the moment the connection is made. NULL for no expiry.
    days = Column(Integer, nullable=True)
    # "waiting", "approved", "rejected", or "closed": withdrawn, used, or put away.
    state = Column(String(16), nullable=False, default="waiting")
    created_at = Column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    decided_at = Column(DateTime(timezone=True), nullable=True)
    reason = Column(Text, nullable=True)
    given_access = Column(String(8), nullable=True)
    given_days = Column(Integer, nullable=True)
