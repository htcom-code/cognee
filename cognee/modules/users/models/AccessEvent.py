from datetime import datetime, timezone

from sqlalchemy import JSON, Column, DateTime, Index, Integer, String, Text, Uuid

from cognee.infrastructure.databases.relational import Base


class AccessEvent(Base):
    """One entry of the audit record (users/approval/history.py).

    Rows are only ever added: a database trigger refuses to change or delete one. They keep the
    addresses and the team's name as they were, and ids without foreign keys, since a row
    outlives what it names.
    """

    __tablename__ = "access_events"
    __table_args__ = (Index("ix_access_events_tenant_id", "tenant_id"),)

    # Counts up, which orders rows of the same moment.
    id = Column(Integer, primary_key=True, autoincrement=True)
    created_at = Column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    action = Column(String(32), nullable=False)
    # Whom it is about, and who did it. No actor: the server itself.
    user_id = Column(Uuid, nullable=True, index=True)
    user_email = Column(String, nullable=True)
    actor_id = Column(Uuid, nullable=True)
    actor_email = Column(String, nullable=True)
    # Set for what belongs to a team, which its managers may read.
    tenant_id = Column(Uuid, nullable=True)
    team_name = Column(String, nullable=True)
    access = Column(String(8), nullable=True)
    reason = Column(Text, nullable=True)
    # "web", "mcp", "api" or "server".
    via = Column(String(8), nullable=False)
    # What else there is to say, by name. NULL on a row from before there was this column, whose
    # ``via`` is "api" for the web UI as well.
    details = Column(JSON, nullable=True)
