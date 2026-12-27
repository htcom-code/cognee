"""Let a sync policy have no interval: the connection syncs only when somebody asks.

Revision ID: e4b8d2f6a0c3
Revises: d5a7c3e9f1b4
Create Date: 2026-12-27 06:00:00.000000

Without it a connection could not leave its owner's default schedule without being paused.
``downgrade`` deletes the policies without an interval, as the column cannot hold them; their
connections follow the owner's default again.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e4b8d2f6a0c3"
down_revision: str | None = "d5a7c3e9f1b4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE_NAME = "integration_sync_policies"


def _set_nullable(nullable: bool) -> None:
    columns = sa.inspect(op.get_bind()).get_columns(TABLE_NAME)
    if next(one for one in columns if one["name"] == "interval_minutes")["nullable"] == nullable:
        return
    with op.batch_alter_table(TABLE_NAME) as table:
        table.alter_column("interval_minutes", existing_type=sa.Integer(), nullable=nullable)


def upgrade() -> None:
    _set_nullable(True)


def downgrade() -> None:
    op.execute(sa.text(f"DELETE FROM {TABLE_NAME} WHERE interval_minutes IS NULL"))
    _set_nullable(False)
