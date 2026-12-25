"""Add the admin scope of MCP, and write down what "admin" roles hold

Revision ID: e3c9a6f1d425
Revises: d2b8f5e0c314
Create Date: 2026-12-25 00:00:02.000000

``user_tenants.mcp_admin`` (model in ``cognee/modules/users/models/UserTenant.py``): with
the scope "write" it lets a member's AI tools manage the team. It is empty for the members
there are, so no tool manages a team until the owner says so.

A role named "admin" used to pass every capability check by its name. That rule is gone, so
each such role is granted the capabilities as rows here: its members can do what they could
before, and nobody anything more.

Idempotent: the column is added only when the inspector says so, and a grant that exists is
left alone. The downgrade drops the column and keeps the grants, which the name rule of the
code before this revision makes redundant, not wrong.
"""

from collections.abc import Sequence
from datetime import datetime, timezone

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e3c9a6f1d425"
down_revision: str | None = "d2b8f5e0c314"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE_NAME = "user_tenants"
COLUMN_NAME = "mcp_admin"
# The catalog when the name rule was removed (CAPABILITY_TYPES in permission_types.py).
CAPABILITIES = ("manage_users", "grant_capabilities", "revoke_capabilities")


def _has_column() -> bool:
    columns = sa.inspect(op.get_bind()).get_columns(TABLE_NAME)
    return COLUMN_NAME in {column["name"] for column in columns}


def upgrade() -> None:
    if not _has_column():
        op.add_column(TABLE_NAME, sa.Column(COLUMN_NAME, sa.Boolean(), nullable=True))

    bind = op.get_bind()
    tables = set(sa.inspect(bind).get_table_names())
    if not {"roles", "principal_capabilities"} <= tables:
        return
    roles = sa.table("roles", sa.column("id"), sa.column("name"), sa.column("tenant_id"))
    grants = sa.table(
        "principal_capabilities",
        sa.column("created_at", sa.DateTime(timezone=True)),
        sa.column("principal_id"),
        sa.column("tenant_id"),
        sa.column("capability"),
    )
    held = {
        (principal_id, capability)
        for principal_id, capability in bind.execute(
            sa.select(grants.c.principal_id, grants.c.capability)
        )
    }
    now = datetime.now(timezone.utc)
    rows = [
        {
            "created_at": now,
            "principal_id": role_id,
            "tenant_id": tenant_id,
            "capability": capability,
        }
        for role_id, tenant_id in bind.execute(
            sa.select(roles.c.id, roles.c.tenant_id).where(roles.c.name == "admin")
        )
        for capability in CAPABILITIES
        if (role_id, capability) not in held
    ]
    if rows:
        op.bulk_insert(grants, rows)


def downgrade() -> None:
    if _has_column():
        with op.batch_alter_table(TABLE_NAME) as batch_op:
            batch_op.drop_column(COLUMN_NAME)
