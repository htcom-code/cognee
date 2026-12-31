"""Keep with a session how many of its answers were rated low.

Revision ID: c3f8a1d6e9b4
Revises: a9c4e2f7b1d3
Create Date: 2026-12-31 00:00:00.000000

The ratings are in the session cache, which may be another database and drops them after its
TTL. Sessions from before begin with 0.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c3f8a1d6e9b4"
down_revision: str | None = "a9c4e2f7b1d3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE_NAME = "session_records"
COLUMN_NAME = "low_rated_count"


def _has_column() -> bool:
    columns = sa.inspect(op.get_bind()).get_columns(TABLE_NAME)
    return any(one["name"] == COLUMN_NAME for one in columns)


def upgrade() -> None:
    if not _has_column():
        op.add_column(
            TABLE_NAME, sa.Column(COLUMN_NAME, sa.Integer(), nullable=False, server_default="0")
        )


def downgrade() -> None:
    if _has_column():
        op.drop_column(TABLE_NAME, COLUMN_NAME)
