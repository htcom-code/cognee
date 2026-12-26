from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import Column, DateTime, ForeignKey, Index, String, Text, Uuid, text

from cognee.infrastructure.databases.relational import Base

_WAITING_FOR_ACCESS = "state = 'waiting' AND kind = 'access'"


class AccessRequest(Base):
    """What a member asks their team for: a higher level, or a dataset.

    Requests to join a team are ``TeamJoinRequest``: those come from outside of it.
    """

    __tablename__ = "access_requests"
    __table_args__ = (
        # One open request for a level per person and team, also when two are sent at once.
        Index(
            "uq_access_requests_waiting",
            "user_id",
            "tenant_id",
            unique=True,
            sqlite_where=text(_WAITING_FOR_ACCESS),
            postgresql_where=text(_WAITING_FOR_ACCESS),
        ),
    )

    id = Column(Uuid, primary_key=True, default=uuid4)
    user_id = Column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    tenant_id = Column(
        Uuid, ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True
    )
    # "access" for a level in the team, or "dataset".
    kind = Column(String(8), nullable=False)
    # The level asked for, or what to do with the dataset: "read", "write" or "admin".
    access = Column(String(8), nullable=False)
    # Which dataset, in the person's words: they do not see the names of what they cannot read.
    about = Column(Text, nullable=True)
    message = Column(Text, nullable=True)
    # "waiting", "accepted", "rejected" or "withdrawn".
    state = Column(String(16), nullable=False, default="waiting")
    created_at = Column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    # The answer. The dataset is kept by name as well, since the row outlives it.
    decided_at = Column(DateTime(timezone=True), nullable=True)
    reason = Column(Text, nullable=True)
    given_access = Column(String(8), nullable=True)
    given_dataset_id = Column(Uuid, nullable=True)
    given_dataset_name = Column(String, nullable=True)
    # When the person had read the answer and put it away.
    closed_at = Column(DateTime(timezone=True), nullable=True)
