"""Add the access limits of a team member

Revision ID: d2b8f5e0c314
Revises: c1a7e4d9b203
Create Date: 2026-12-25 00:00:01.000000

``user_tenants.access`` and ``user_tenants.mcp_scope`` (model in
``cognee/modules/users/models/UserTenant.py``). Both are empty for the members there are,
which means what they could do before: read and write.

Idempotent: a column is added or dropped only when the inspector says so.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "d2b8f5e0c314"
down_revision: str | None = "c1a7e4d9b203"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE_NAME = "user_tenants"
COLUMNS = ("access", "mcp_scope")


def _existing_columns() -> set[str]:
    return {column["name"] for column in sa.inspect(op.get_bind()).get_columns(TABLE_NAME)}


def upgrade() -> None:
    existing = _existing_columns()
    for name in COLUMNS:
        if name not in existing:
            op.add_column(TABLE_NAME, sa.Column(name, sa.String(length=8), nullable=True))


def downgrade() -> None:
    existing = _existing_columns()
    with op.batch_alter_table(TABLE_NAME) as batch_op:
        for name in COLUMNS:
            if name in existing:
                batch_op.drop_column(name)
