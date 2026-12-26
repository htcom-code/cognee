"""Add details of the audit record and why a call failed

Revision ID: d5a7c3e9f1b4
Revises: c8f3d1b6e4a2
Create Date: 2026-12-27 00:00:00.000000

Rows that are there keep NULL in both. Idempotent: a column is added or dropped only when the
inspector says so.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "d5a7c3e9f1b4"
down_revision: str | None = "c8f3d1b6e4a2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_COLUMNS = (
    ("access_events", "details", sa.JSON()),
    ("call_logs", "problem", sa.String(length=16)),
)


def _has_column(table: str, name: str) -> bool:
    return name in {column["name"] for column in sa.inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    for table, name, type_ in _COLUMNS:
        if not _has_column(table, name):
            op.add_column(table, sa.Column(name, type_, nullable=True))


def downgrade() -> None:
    for table, name, _ in _COLUMNS:
        if _has_column(table, name):
            op.drop_column(table, name)
