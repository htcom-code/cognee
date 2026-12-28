"""Add source requests

Revision ID: d7f3a9c1e5b8
Revises: c5b2e8d4f7a1
Create Date: 2026-12-29 00:00:00.000000

``source_requests`` (model in ``cognee/modules/users/models/SourceRequest.py``) starts empty.

Idempotent: the table is made or dropped only when the inspector says so.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "d7f3a9c1e5b8"
down_revision: str | None = "c5b2e8d4f7a1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE_NAME = "source_requests"
_WAITING = "state = 'waiting'"


def _exists() -> bool:
    return TABLE_NAME in sa.inspect(op.get_bind()).get_table_names()


def upgrade() -> None:
    if _exists():
        return
    op.create_table(
        TABLE_NAME,
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("service", sa.String(length=64), nullable=False),
        sa.Column("message", sa.Text(), nullable=True),
        sa.Column("state", sa.String(length=16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reason", sa.Text(), nullable=True),
    )
    op.create_index(
        "uq_source_requests_waiting",
        TABLE_NAME,
        ["user_id", "service"],
        unique=True,
        sqlite_where=sa.text(_WAITING),
        postgresql_where=sa.text(_WAITING),
    )


def downgrade() -> None:
    if _exists():
        op.drop_table(TABLE_NAME)
