from uuid import UUID as uuid_UUID

from fastapi_users import schemas
from fastapi_users.db import SQLAlchemyBaseUserTableUUID
from sqlalchemy import Boolean, Column, ForeignKey, String, Uuid
from sqlalchemy.orm import Mapped, relationship

from .Principal import Principal
from .Role import Role
from .Tenant import Tenant
from .UserRole import UserRole
from .UserTenant import UserTenant


class User(SQLAlchemyBaseUserTableUUID, Principal):
    __tablename__ = "users"

    id = Column(Uuid, ForeignKey("principals.id", ondelete="CASCADE"), primary_key=True)

    # Foreign key to current Tenant (Many-to-One relationship)
    tenant_id = Column(Uuid, ForeignKey("tenants.id"))

    # Parent user — when an agent/service user creates datasets, the parent
    # inherits full permissions automatically. Null for regular human users.
    parent_user_id = Column(Uuid, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)

    # NULL is approved. "waiting" and "rejected" accounts are inactive as well, so whatever
    # checks only is_active refuses them. See cognee/modules/users/approval.
    account_status = Column(String(length=16), nullable=True)

    # "system" for a system account, else NULL: a person, or an agent by parent_user_id. The
    # rest is for system accounts only: the name they are shown by, whether their keys work
    # without our MCP server, and whether they renew them. See cognee/modules/users/system_accounts.
    kind = Column(String(length=16), nullable=True)
    name = Column(String, nullable=True, unique=True, index=True)
    api_access = Column(Boolean, nullable=True)
    renews_keys = Column(Boolean, nullable=True)

    # Of the web UI when the person last used it, for what is sent to them. NULL before that.
    language = Column(String(length=8), nullable=True)

    # Many-to-Many Relationship with Roles
    roles: Mapped[list["Role"]] = relationship(
        "Role",
        secondary=UserRole.__tablename__,
        back_populates="users",
    )

    # Many-to-Many Relationship with Tenants user is a part of
    tenants: Mapped[list["Tenant"]] = relationship(
        "Tenant",
        secondary=UserTenant.__tablename__,
        back_populates="users",
    )

    # ACL Relationship (One-to-Many)
    acls = relationship("ACL", back_populates="principal", cascade="all, delete")

    # Capabilities granted to the user personally (One-to-Many). Deleted with
    # the user through the ORM, as acls are, because the CASCADE on
    # principal_capabilities.principal_id is not enforced on SQLite. Named by
    # foreign key because granted_by also points at users.
    capabilities = relationship(
        "PrincipalCapability",
        foreign_keys="PrincipalCapability.principal_id",
        cascade="all, delete",
    )

    __mapper_args__ = {
        "polymorphic_identity": "user",
    }


# Keep these schemas in sync with User model
class UserRead(schemas.BaseUser[uuid_UUID]):
    tenant_id: uuid_UUID | None = None
    parent_user_id: uuid_UUID | None = None
    kind: str | None = None
    name: str | None = None


class UserCreate(schemas.BaseUserCreate):
    """What the public sign-up route accepts. It has no ``parent_user_id``: a
    parent can see its child's agents and sessions and is granted every dataset
    the child creates, so a parent is set only by ``create_agent``."""

    is_verified: bool = True


class InternalUserCreate(UserCreate):
    """``UserCreate`` plus the parent, for ``create_user`` only."""

    parent_user_id: uuid_UUID | None = None


class UserUpdate(schemas.BaseUserUpdate):
    pass
