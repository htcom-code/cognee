from datetime import datetime, timezone

from sqlalchemy import Boolean, Column, DateTime, ForeignKey, String, Uuid

from cognee.infrastructure.databases.relational import Base


class UserTenant(Base):
    __tablename__ = "user_tenants"

    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    user_id = Column(Uuid, ForeignKey("users.id"), primary_key=True)
    tenant_id = Column(Uuid, ForeignKey("tenants.id"), primary_key=True)

    # What the member may do in the team at most, whatever was shared with them: "read" or
    # "write". NULL is "write". The third level, "admin", is not stored here: it is holding
    # the manage_users capability. See cognee/modules/users/team_access.
    access = Column(String(length=8), nullable=True)
    # What an AI tool connected through MCP may do for the member at most: "off", "read" or
    # "write". NULL is the default of the team. For "admin" see mcp_admin.
    mcp_scope = Column(String(length=8), nullable=True)
    # With "write" above, the AI tool may manage the team too: the "admin" scope. A column of
    # its own, so that an image from before that scope reads "write".
    mcp_admin = Column(Boolean, nullable=True)
