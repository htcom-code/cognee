"""Add the list of backups

Revision ID: c5b2e8d4f7a1
Revises: a1c7e5b9d3f2
Create Date: 2026-12-27 12:00:00.000000

``backups`` starts empty. Idempotent: the table is made or dropped only when the inspector
says so.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c5b2e8d4f7a1"
down_revision: str | None = "a1c7e5b9d3f2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE_NAME = "backups"


def _has_table() -> bool:
    return TABLE_NAME in sa.inspect(op.get_bind()).get_table_names()


def upgrade() -> None:
    if _has_table():
        return
    op.create_table(
        TABLE_NAME,
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("started_by", sa.String(), nullable=False),
        sa.Column("state", sa.String(length=8), nullable=False),
        sa.Column("problem", sa.String(length=16), nullable=True),
        sa.Column("size_bytes", sa.BigInteger(), nullable=True),
        sa.Column("documents", sa.Integer(), nullable=True),
        sa.Column("missing_documents", sa.Integer(), nullable=True),
        sa.Column("things", sa.Integer(), nullable=True),
        sa.Column("relations", sa.Integer(), nullable=True),
        sa.Column("commit", sa.String(length=64), nullable=True),
        sa.Column("push_state", sa.String(length=8), nullable=True),
        sa.Column("pushed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("push_problem", sa.String(length=16), nullable=True),
    )
    op.create_index("ix_backups_started_at", TABLE_NAME, ["started_at"])


def downgrade() -> None:
    if _has_table():
        op.drop_table(TABLE_NAME)
