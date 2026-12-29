from datetime import datetime, timezone
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import JSON, DateTime, ForeignKey, Index, LargeBinary, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from cognee.infrastructure.databases.relational.ModelBase import Base


def _now() -> datetime:
    return datetime.now(timezone.utc)


class McpSource(Base):
    """An MCP server that an administrator registered as a data source.

    Accounts at it are ``IntegrationCredential`` rows whose ``provider`` is the id of this row.
    """

    __tablename__ = "mcp_sources"

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    # "draft" (never saved), "on" or "off".
    state: Mapped[str] = mapped_column(String(16), nullable=False, default="draft")
    # What counts (``mcp/wish.py``), and what the server offered when that was checked. None for
    # a draft.
    wish: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    checked: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # What an administrator wrote and has not saved: "wish", "checked", and what it was checked
    # with, the "key" (encrypted) or the "login" (``mcp/login.py``).
    pending: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    # "toolsGone" or "noAnswer", as the last use of it ended.
    trouble: Mapped[str | None] = mapped_column(String(16), nullable=True)
    changed_by: Mapped[str] = mapped_column(String, nullable=False)
    changed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_now
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_now
    )


class McpImage(Base):
    """The picture of a data source. It never changes: a new picture is a new row."""

    __tablename__ = "mcp_images"

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    source_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("mcp_sources.id", ondelete="CASCADE"), nullable=False, index=True
    )
    media_type: Mapped[str] = mapped_column(String(32), nullable=False)
    data: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)


class McpLogin(Base):
    """What the MCP library keeps of sign-ins (``mcp/login.py``), encrypted."""

    __tablename__ = "mcp_logins"

    key: Mapped[str] = mapped_column(String(160), primary_key=True)
    # Changes with every write, for the library's compare-and-set.
    digest: Mapped[str] = mapped_column(String(64), nullable=False)
    locked: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class McpWrite(Base):
    """Something cognee wants to write, or wrote, at an MCP server for an answer."""

    __tablename__ = "mcp_writes"
    __table_args__ = (Index("ix_mcp_writes_turn", "user_id", "session_id", "turn_id"),)

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    # No foreign key: what was written stays to be read after the source is deleted.
    source_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    credential_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    user_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    session_id: Mapped[str] = mapped_column(Text, nullable=False)
    turn_id: Mapped[str] = mapped_column(String(64), nullable=False)
    dataset_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    tool: Mapped[str] = mapped_column(Text, nullable=False)
    arguments: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    # The question, when it was asked and what was found, as the conversation has them: that
    # is dropped after a time, and this waits until somebody decides.
    turn: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    # What the page shows of it: the source, account, title, place, text and text before.
    shown: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    # "waiting", "writing", "done", "rejected", "refused" or "unknown".
    state: Mapped[str] = mapped_column(String(16), nullable=False, default="waiting")
    moved: Mapped[bool] = mapped_column(nullable=False, default=False)
    href: Mapped[str | None] = mapped_column(Text, nullable=True)
    # What the service answered, for what cognee says afterwards.
    answer: Mapped[str | None] = mapped_column(Text, nullable=True)
    # What cognee said when this one was decided as the last of its turn.
    after: Mapped[str | None] = mapped_column(Text, nullable=True)
    asked_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_now
    )
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
