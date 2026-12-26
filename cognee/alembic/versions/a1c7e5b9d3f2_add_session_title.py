"""Keep the first question of a session with its row, to list and to find sessions by it.

Revision ID: a1c7e5b9d3f2
Revises: e4b8d2f6a0c3
Create Date: 2026-12-27 09:00:00.000000

The turns are in the session cache, which may be another database. Rows from before have no
title until sessions are listed for the first time (``session_lifecycle.conversations``).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a1c7e5b9d3f2"
down_revision: str | None = "e4b8d2f6a0c3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE_NAME = "session_records"


def _has_title() -> bool:
    columns = sa.inspect(op.get_bind()).get_columns(TABLE_NAME)
    return any(one["name"] == "title" for one in columns)


def upgrade() -> None:
    if not _has_title():
        op.add_column(TABLE_NAME, sa.Column("title", sa.Text(), nullable=True))


def downgrade() -> None:
    if _has_title():
        op.drop_column(TABLE_NAME, "title")
