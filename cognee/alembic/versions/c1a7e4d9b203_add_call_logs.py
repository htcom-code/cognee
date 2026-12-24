"""Add the call log

Revision ID: c1a7e4d9b203
Revises: 5c66d4335e22
Create Date: 2026-12-25 00:00:00.000000

``call_logs`` holds one row per call of the server (model in
``cognee/modules/call_log/models.py``). No foreign keys: a row outlives the
user, team or dataset it names.

Idempotent: the table is created or dropped only when the inspector says so.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c1a7e4d9b203"
down_revision: str | None = "5c66d4335e22"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE_NAME = "call_logs"
INDEXES = (
    ("ix_call_logs_user_created_at", ["user_id", "created_at"]),
    ("ix_call_logs_tenant_created_at", ["tenant_id", "created_at"]),
    ("ix_call_logs_created_at", ["created_at"]),
)


def upgrade() -> None:
    if sa.inspect(op.get_bind()).has_table(TABLE_NAME):
        return
    op.create_table(
        TABLE_NAME,
        sa.Column("id", sa.Uuid(), nullable=False, primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=True),
        sa.Column("source", sa.String(length=8), nullable=False),
        sa.Column("action", sa.String(length=64), nullable=False),
        sa.Column("tool", sa.String(length=64), nullable=True),
        sa.Column("dataset_ids", sa.JSON(), nullable=False),
        sa.Column("target", sa.String(), nullable=True),
        sa.Column("success", sa.Boolean(), nullable=False),
        sa.Column("duration_ms", sa.Integer(), nullable=False),
        sa.Column("merge_key", sa.String(length=64), nullable=True, unique=True),
    )
    for index_name, columns in INDEXES:
        op.create_index(index_name, TABLE_NAME, columns, unique=False)


def downgrade() -> None:
    if sa.inspect(op.get_bind()).has_table(TABLE_NAME):
        op.drop_table(TABLE_NAME)
