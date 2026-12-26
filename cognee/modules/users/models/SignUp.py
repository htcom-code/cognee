from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import Column, DateTime, String, Uuid

from cognee.infrastructure.databases.relational import Base


class SignUp(Base):
    """Somebody who asked for an account and has not confirmed the address yet.

    There is no account until then. One row for an address: a newer one takes its place, and
    with it the link in the older mail stops working.
    """

    __tablename__ = "sign_ups"

    id = Column(Uuid, primary_key=True, default=uuid4)
    email = Column(String(length=320), nullable=False, unique=True)
    hashed_password = Column(String(length=1024), nullable=False)
    token_hash = Column(String(length=64), nullable=False, unique=True)
    created_at = Column(
        DateTime(timezone=True), nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    expires_at = Column(DateTime(timezone=True), nullable=False, index=True)
