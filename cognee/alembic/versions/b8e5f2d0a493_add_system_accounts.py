"""Add system accounts

Revision ID: b8e5f2d0a493
Revises: a7d4e1c9b382
Create Date: 2026-12-25 00:00:04.000000

Columns of ``users`` (model in ``cognee/modules/users/models/User.py``), all empty for the
accounts there are: ``kind`` ("system", or empty for a person or an agent), ``name``, which no
two accounts share, ``api_access`` and ``renews_keys``.

Idempotent: a column or index is made or dropped only when the inspector says so.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b8e5f2d0a493"
down_revision: str | None = "a7d4e1c9b382"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE_NAME = "users"
INDEX_NAME = "ix_users_name"
COLUMNS = {
    "kind": sa.String(length=16),
    "name": sa.String(),
    "api_access": sa.Boolean(),
    "renews_keys": sa.Boolean(),
}


def _existing() -> tuple[set[str], set[str]]:
    inspector = sa.inspect(op.get_bind())
    return (
        {column["name"] for column in inspector.get_columns(TABLE_NAME)},
        {index["name"] for index in inspector.get_indexes(TABLE_NAME)},
    )


def upgrade() -> None:
    columns, indexes = _existing()
    for name, type_ in COLUMNS.items():
        if name not in columns:
            op.add_column(TABLE_NAME, sa.Column(name, type_, nullable=True))
    if INDEX_NAME not in indexes:
        op.create_index(INDEX_NAME, TABLE_NAME, ["name"], unique=True)


def downgrade() -> None:
    """Without ``kind`` a system account would pass for a person: they are switched off first."""
    columns, indexes = _existing()
    if "kind" in columns:
        op.execute("UPDATE users SET is_active = false WHERE kind = 'system'")
    if INDEX_NAME in indexes:
        op.drop_index(INDEX_NAME, table_name=TABLE_NAME)
    with op.batch_alter_table(TABLE_NAME) as batch_op:
        for name in COLUMNS:
            if name in columns:
                batch_op.drop_column(name)
