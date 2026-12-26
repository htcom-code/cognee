"""Add access requests

Revision ID: f4c1b7a9e256
Revises: b8e5f2d0a493
Create Date: 2026-12-27 00:00:00.000000

``access_requests`` (model in ``cognee/modules/users/models/AccessRequest.py``) starts empty.

Idempotent: the table is made or dropped only when the inspector says so.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "f4c1b7a9e256"
down_revision: str | None = "b8e5f2d0a493"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE_NAME = "access_requests"
_WAITING_FOR_ACCESS = "state = 'waiting' AND kind = 'access'"


def _exists() -> bool:
    return TABLE_NAME in sa.inspect(op.get_bind()).get_table_names()


def _reference(name: str, target: str) -> sa.Column:
    return sa.Column(
        name, sa.Uuid(), sa.ForeignKey(f"{target}.id", ondelete="CASCADE"), nullable=False
    )


def upgrade() -> None:
    if _exists():
        return
    op.create_table(
        TABLE_NAME,
        sa.Column("id", sa.Uuid(), primary_key=True),
        _reference("user_id", "users"),
        _reference("tenant_id", "tenants"),
        sa.Column("kind", sa.String(length=8), nullable=False),
        sa.Column("access", sa.String(length=8), nullable=False),
        sa.Column("about", sa.Text(), nullable=True),
        sa.Column("message", sa.Text(), nullable=True),
        sa.Column("state", sa.String(length=16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("given_access", sa.String(length=8), nullable=True),
        sa.Column("given_dataset_id", sa.Uuid(), nullable=True),
        sa.Column("given_dataset_name", sa.String(), nullable=True),
        sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_access_requests_tenant_id", TABLE_NAME, ["tenant_id"])
    op.create_index(
        "uq_access_requests_waiting",
        TABLE_NAME,
        ["user_id", "tenant_id"],
        unique=True,
        sqlite_where=sa.text(_WAITING_FOR_ACCESS),
        postgresql_where=sa.text(_WAITING_FOR_ACCESS),
    )


def downgrade() -> None:
    if _exists():
        op.drop_table(TABLE_NAME)
