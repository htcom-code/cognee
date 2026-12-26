from datetime import datetime, timezone

from sqlalchemy import JSON, Column, DateTime, String

from cognee.infrastructure.databases.relational import Base


class ServerSetting(Base):
    """What a server administrator set in the web UI, for the whole server."""

    __tablename__ = "server_settings"

    name = Column(String(64), primary_key=True)
    value = Column(JSON, nullable=False)
    updated_at = Column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )
