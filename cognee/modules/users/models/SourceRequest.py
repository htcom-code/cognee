from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import Column, DateTime, ForeignKey, Index, String, Text, Uuid, text

from cognee.infrastructure.databases.relational import Base

_WAITING = "state = 'waiting'"


class SourceRequest(Base):
    """A data source somebody asks the server administrators to switch on."""

    __tablename__ = "source_requests"
    __table_args__ = (
        # One open request per person and service, also when two are sent at once.
        Index(
            "uq_source_requests_waiting",
            "user_id",
            "service",
            unique=True,
            sqlite_where=text(_WAITING),
            postgresql_where=text(_WAITING),
        ),
    )

    id = Column(Uuid, primary_key=True, default=uuid4)
    user_id = Column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    # The provider's key, "google_drive".
    service = Column(String(64), nullable=False)
    message = Column(Text, nullable=True)
    # "waiting", "accepted", "rejected", or "closed": withdrawn, or put away.
    state = Column(String(16), nullable=False, default="waiting")
    created_at = Column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    decided_at = Column(DateTime(timezone=True), nullable=True)
    reason = Column(Text, nullable=True)
