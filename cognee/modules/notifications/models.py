"""What was to be told, each message that goes out for it, and the MCP servers that take them."""

from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import (
    JSON,
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    Uuid,
)

from cognee.infrastructure.databases.relational import Base


def _now() -> datetime:
    return datetime.now(timezone.utc)


class Notice(Base):
    """Something that happened and that somebody is told about (``events.py``)."""

    __tablename__ = "notices"
    __table_args__ = (
        Index("ix_notices_planned_at", "planned_at"),
        Index("ix_notices_request_id", "request_id"),
    )

    id = Column(Uuid, primary_key=True, default=uuid4)
    event = Column(String(32), nullable=False)
    # Whom it is about, who is also told unless it is for the people who decide.
    user_id = Column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    # The team whose settings count as well. None for what belongs to the server.
    tenant_id = Column(Uuid, ForeignKey("tenants.id", ondelete="CASCADE"), nullable=True)
    # The request that is made or answered. For an account it is the id of the account.
    request_id = Column(Uuid, nullable=True)
    # What the text names, as it was: addresses, the team, the level, the reason.
    details = Column(JSON, nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, default=_now)
    # When the worker decided who gets it. None before.
    planned_at = Column(DateTime(timezone=True), nullable=True)


class NotificationWay(Base):
    """An MCP server that takes notifications, with the tools to call and what to give them."""

    __tablename__ = "notification_ways"

    id = Column(Uuid, primary_key=True, default=uuid4)
    # The team that registered it. None for one of the server.
    tenant_id = Column(
        Uuid, ForeignKey("tenants.id", ondelete="CASCADE"), nullable=True, index=True
    )
    name = Column(Text, nullable=False)
    address = Column(Text, nullable=False)
    # Encrypted (``secret_box.py``). None when the server asks for none.
    credential = Column(JSON, nullable=True)
    post = Column(JSON, nullable=False)
    ticket_at = Column(Text, nullable=True)
    close = Column(JSON, nullable=True)
    read = Column(JSON, nullable=True)
    # That of the person who saved it: what arrives there is read by nobody in particular.
    language = Column(String(8), nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, default=_now)


class NoticeDelivery(Base):
    """One message: a mail to a person, or a call of a tool."""

    __tablename__ = "notice_deliveries"
    __table_args__ = (Index("ix_notice_deliveries_state_next_at", "state", "next_at"),)

    id = Column(Uuid, primary_key=True, default=uuid4)
    notice_id = Column(
        Uuid, ForeignKey("notices.id", ondelete="CASCADE"), nullable=False, index=True
    )
    # "mail", or for a way "post", "close" (the decision) or "tell" (what became of an answer).
    kind = Column(String(8), nullable=False)
    recipient_id = Column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=True)
    way_id = Column(Uuid, ForeignKey("notification_ways.id", ondelete="CASCADE"), nullable=True)
    # "waiting", "sent" or "failed", which is given up.
    state = Column(String(8), nullable=False, default="waiting")
    tries = Column(Integer, nullable=False, default=0)
    next_at = Column(DateTime(timezone=True), nullable=False, default=_now)
    problem = Column(String(16), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=_now)
    # The number of the ticket a "post" made, or that the others go to.
    ticket = Column(Text, nullable=True)
    # What a "close" or a "tell" says.
    text = Column(Text, nullable=True)
    # For a "post": the ticket still waits for a decision.
    open = Column(Boolean, nullable=False, default=False)
    # For a "post": fingerprints of the answers in the ticket that were dealt with.
    seen = Column(JSON, nullable=False, default=list)
