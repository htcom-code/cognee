from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import Column, DateTime, ForeignKey, Index, String, Text, Uuid, text

from cognee.infrastructure.databases.relational import Base


class TeamJoinRequest(Base):
    """A person's request to join a team. Asking again makes a new row."""

    __tablename__ = "team_join_requests"
    __table_args__ = (
        # One open request per person and team, also when two are sent at once.
        Index(
            "uq_team_join_requests_waiting",
            "user_id",
            "tenant_id",
            unique=True,
            sqlite_where=text("state = 'waiting'"),
            postgresql_where=text("state = 'waiting'"),
        ),
    )

    id = Column(Uuid, primary_key=True, default=uuid4)
    user_id = Column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    tenant_id = Column(
        Uuid, ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True
    )
    # "waiting", "accepted", "rejected" or "withdrawn".
    state = Column(String(16), nullable=False, default="waiting")
    created_at = Column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    # What the person wrote, and the answer.
    message = Column(Text, nullable=True)
    decided_at = Column(DateTime(timezone=True), nullable=True)
    reason = Column(Text, nullable=True)
