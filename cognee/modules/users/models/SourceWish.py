from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import Column, DateTime, ForeignKey, String, Text, Uuid

from cognee.infrastructure.databases.relational import Base


class SourceWish(Base):
    """A service somebody would like as a data source and that cognee does not know yet."""

    __tablename__ = "source_wishes"

    id = Column(Uuid, primary_key=True, default=uuid4)
    user_id = Column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    # As the person wrote it.
    name = Column(String(80), nullable=False)
    message = Column(Text, nullable=True)
    # "waiting", or "closed": withdrawn, or read by an administrator, which alone sets the date.
    state = Column(String(16), nullable=False, default="waiting")
    created_at = Column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    decided_at = Column(DateTime(timezone=True), nullable=True)
