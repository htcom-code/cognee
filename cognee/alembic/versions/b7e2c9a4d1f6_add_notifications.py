"""Add notifications

Revision ID: b7e2c9a4d1f6
Revises: a3d9e6c2f718
Create Date: 2026-12-27 00:00:00.000000

``notices``, ``notification_ways`` and ``notice_deliveries`` start empty: nobody is told of what
happened before. ``users.language`` stays NULL until the person uses the web UI again.

Idempotent: a table or column is made or dropped only when the inspector says so.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b7e2c9a4d1f6"
down_revision: str | None = "a3d9e6c2f718"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# In the order they can be dropped in.
_TABLES = ("notice_deliveries", "notification_ways", "notices")


def _tables() -> set[str]:
    return set(sa.inspect(op.get_bind()).get_table_names())


def _has_language() -> bool:
    columns = sa.inspect(op.get_bind()).get_columns("users")
    return any(column["name"] == "language" for column in columns)


def _reference(name: str, target: str, nullable: bool = True) -> sa.Column:
    return sa.Column(
        name, sa.Uuid(), sa.ForeignKey(f"{target}.id", ondelete="CASCADE"), nullable=nullable
    )


def _time(name: str, nullable: bool = False) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=nullable)


def upgrade() -> None:
    tables = _tables()
    if "notices" not in tables:
        op.create_table(
            "notices",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("event", sa.String(length=32), nullable=False),
            _reference("user_id", "users", nullable=False),
            _reference("tenant_id", "tenants"),
            sa.Column("request_id", sa.Uuid(), nullable=True),
            sa.Column("details", sa.JSON(), nullable=False),
            _time("created_at"),
            _time("planned_at", nullable=True),
        )
        op.create_index("ix_notices_planned_at", "notices", ["planned_at"])
        op.create_index("ix_notices_request_id", "notices", ["request_id"])
    if "notification_ways" not in tables:
        op.create_table(
            "notification_ways",
            sa.Column("id", sa.Uuid(), primary_key=True),
            _reference("tenant_id", "tenants"),
            sa.Column("name", sa.Text(), nullable=False),
            sa.Column("address", sa.Text(), nullable=False),
            sa.Column("credential", sa.JSON(), nullable=True),
            sa.Column("post", sa.JSON(), nullable=False),
            sa.Column("ticket_at", sa.Text(), nullable=True),
            sa.Column("close", sa.JSON(), nullable=True),
            sa.Column("read", sa.JSON(), nullable=True),
            sa.Column("language", sa.String(length=8), nullable=False),
            _time("created_at"),
        )
        op.create_index("ix_notification_ways_tenant_id", "notification_ways", ["tenant_id"])
    if "notice_deliveries" not in tables:
        op.create_table(
            "notice_deliveries",
            sa.Column("id", sa.Uuid(), primary_key=True),
            _reference("notice_id", "notices", nullable=False),
            sa.Column("kind", sa.String(length=8), nullable=False),
            _reference("recipient_id", "users"),
            _reference("way_id", "notification_ways"),
            sa.Column("state", sa.String(length=8), nullable=False),
            sa.Column("tries", sa.Integer(), nullable=False),
            _time("next_at"),
            sa.Column("problem", sa.String(length=16), nullable=True),
            _time("created_at"),
            sa.Column("ticket", sa.Text(), nullable=True),
            sa.Column("text", sa.Text(), nullable=True),
            sa.Column("open", sa.Boolean(), nullable=False),
            sa.Column("seen", sa.JSON(), nullable=False),
        )
        op.create_index("ix_notice_deliveries_notice_id", "notice_deliveries", ["notice_id"])
        op.create_index(
            "ix_notice_deliveries_state_next_at", "notice_deliveries", ["state", "next_at"]
        )
    if not _has_language():
        op.add_column("users", sa.Column("language", sa.String(length=8), nullable=True))


def downgrade() -> None:
    if _has_language():
        op.drop_column("users", "language")
    for table in _TABLES:
        if table in _tables():
            op.drop_table(table)
