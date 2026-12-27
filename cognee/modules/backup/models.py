from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import BigInteger, Column, DateTime, Index, Integer, String, Uuid

from cognee.infrastructure.databases.relational import Base


class Backup(Base):
    """One backup, also one that failed."""

    __tablename__ = "backups"
    __table_args__ = (Index("ix_backups_started_at", "started_at"),)

    id = Column(Uuid, primary_key=True, default=uuid4)
    started_at = Column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    finished_at = Column(DateTime(timezone=True), nullable=True)
    # The address of the administrator, as it was.
    started_by = Column(String, nullable=False)
    # "running", "done" or "failed".
    state = Column(String(8), nullable=False, default="running")
    # Why it failed: "interrupted", "no_space" or "failed", with the rest in the server log.
    problem = Column(String(16), nullable=True)
    # Of the database file.
    size_bytes = Column(BigInteger, nullable=True)
    documents = Column(Integer, nullable=True)
    # Documents whose file could not be read, so that it is not in the backup.
    missing_documents = Column(Integer, nullable=True)
    things = Column(Integer, nullable=True)
    relations = Column(Integer, nullable=True)
    commit = Column(String(64), nullable=True)
    # "done" or "failed". None: nothing was pushed.
    push_state = Column(String(8), nullable=True)
    pushed_at = Column(DateTime(timezone=True), nullable=True)
    # A value of ``repository.PushProblem``.
    push_problem = Column(String(16), nullable=True)
