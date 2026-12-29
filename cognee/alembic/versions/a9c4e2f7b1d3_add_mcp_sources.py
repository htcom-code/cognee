"""Add MCP servers as data sources

Revision ID: a9c4e2f7b1d3
Revises: d7f3a9c1e5b8
Create Date: 2026-12-29 00:00:00.000000

The tables of ``cognee/modules/integrations/models/McpSource.py``. They start empty.

Idempotent: a table is made or dropped only when the inspector says so.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a9c4e2f7b1d3"
down_revision: str | None = "d7f3a9c1e5b8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _tables() -> set[str]:
    return set(sa.inspect(op.get_bind()).get_table_names())


def _moment(name: str, nullable: bool = False) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=nullable)


def upgrade() -> None:
    there = _tables()
    if "mcp_sources" not in there:
        op.create_table(
            "mcp_sources",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("state", sa.String(length=16), nullable=False),
            sa.Column("wish", sa.JSON(), nullable=True),
            sa.Column("checked", sa.JSON(), nullable=True),
            sa.Column("pending", sa.JSON(), nullable=True),
            sa.Column("trouble", sa.String(length=16), nullable=True),
            sa.Column("changed_by", sa.String(), nullable=False),
            _moment("changed_at"),
            _moment("created_at"),
        )
    if "mcp_images" not in there:
        op.create_table(
            "mcp_images",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column(
                "source_id",
                sa.Uuid(),
                sa.ForeignKey("mcp_sources.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("media_type", sa.String(length=32), nullable=False),
            sa.Column("data", sa.LargeBinary(), nullable=False),
        )
        op.create_index("ix_mcp_images_source_id", "mcp_images", ["source_id"])
    if "mcp_logins" not in there:
        op.create_table(
            "mcp_logins",
            sa.Column("key", sa.String(length=160), primary_key=True),
            sa.Column("digest", sa.String(length=64), nullable=False),
            sa.Column("locked", sa.JSON(), nullable=False),
            _moment("expires_at", nullable=True),
        )
    if "mcp_writes" not in there:
        op.create_table(
            "mcp_writes",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("source_id", sa.Uuid(), nullable=False),
            sa.Column("credential_id", sa.Uuid(), nullable=True),
            sa.Column(
                "user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
            ),
            sa.Column("session_id", sa.Text(), nullable=False),
            sa.Column("turn_id", sa.String(length=64), nullable=False),
            sa.Column("dataset_id", sa.Uuid(), nullable=False),
            sa.Column("tool", sa.Text(), nullable=False),
            sa.Column("arguments", sa.JSON(), nullable=False),
            sa.Column("turn", sa.JSON(), nullable=False),
            sa.Column("shown", sa.JSON(), nullable=False),
            sa.Column("state", sa.String(length=16), nullable=False),
            sa.Column("moved", sa.Boolean(), nullable=False),
            sa.Column("href", sa.Text(), nullable=True),
            sa.Column("answer", sa.Text(), nullable=True),
            sa.Column("after", sa.Text(), nullable=True),
            _moment("asked_at"),
            _moment("decided_at", nullable=True),
        )
        op.create_index("ix_mcp_writes_turn", "mcp_writes", ["user_id", "session_id", "turn_id"])


def downgrade() -> None:
    there = _tables()
    for name in ("mcp_writes", "mcp_logins", "mcp_images", "mcp_sources"):
        if name in there:
            op.drop_table(name)
