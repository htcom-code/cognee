"""Add connections of AI tools

Revision ID: a3d9e6c2f718
Revises: f4c1b7a9e256
Create Date: 2026-12-27 00:00:00.000000

``mcp_connections``, ``connection_requests`` and ``server_settings`` start empty. The new
columns of ``user_api_key`` stay NULL for the keys there are, which limits them to nothing, and
``call_logs.connection_id`` stays NULL for the calls there are.

Idempotent: a table, column or index is made or dropped only when the inspector says so.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a3d9e6c2f718"
down_revision: str | None = "f4c1b7a9e256"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_KEYS, _CALLS = "user_api_key", "call_logs"
_CALLS_INDEX = "ix_call_logs_connection_created_at"
_TABLES = ("mcp_connections", "connection_requests", "server_settings")


def _tables() -> set[str]:
    return set(sa.inspect(op.get_bind()).get_table_names())


def _columns(table: str) -> set[str]:
    return {column["name"] for column in sa.inspect(op.get_bind()).get_columns(table)}


def _indexes(table: str) -> set[str | None]:
    return {index["name"] for index in sa.inspect(op.get_bind()).get_indexes(table)}


def _reference(name: str, target: str) -> sa.Column:
    return sa.Column(
        name, sa.Uuid(), sa.ForeignKey(f"{target}.id", ondelete="CASCADE"), nullable=False
    )


def _time(name: str, nullable: bool = True) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=nullable)


def upgrade() -> None:
    tables = _tables()
    if "mcp_connections" not in tables:
        op.create_table(
            "mcp_connections",
            sa.Column("id", sa.Uuid(), primary_key=True),
            _reference("user_id", "users"),
            sa.Column("tool", sa.Text(), nullable=False),
            sa.Column("name", sa.Text(), nullable=False),
            _reference("tenant_id", "tenants"),
            sa.Column("access", sa.String(length=8), nullable=False),
            sa.Column("token_hash", sa.String(), nullable=False, unique=True),
            sa.Column("password_fingerprint", sa.String(), nullable=False),
            _time("created_at", nullable=False),
            _time("expires_at"),
            _time("last_used_at"),
        )
        op.create_index("ix_mcp_connections_user_id", "mcp_connections", ["user_id"])
    if "connection_requests" not in tables:
        op.create_table(
            "connection_requests",
            sa.Column("id", sa.Uuid(), primary_key=True),
            _reference("user_id", "users"),
            _reference("tenant_id", "tenants"),
            sa.Column("method", sa.String(length=8), nullable=False),
            sa.Column("name", sa.Text(), nullable=False),
            sa.Column("returns_to", sa.Text(), nullable=True),
            sa.Column("purpose", sa.Text(), nullable=False),
            sa.Column("access", sa.String(length=8), nullable=False),
            sa.Column("days", sa.Integer(), nullable=True),
            sa.Column("state", sa.String(length=16), nullable=False),
            _time("created_at", nullable=False),
            _time("decided_at"),
            sa.Column("reason", sa.Text(), nullable=True),
            sa.Column("given_access", sa.String(length=8), nullable=True),
            sa.Column("given_days", sa.Integer(), nullable=True),
        )
        op.create_index("ix_connection_requests_user_id", "connection_requests", ["user_id"])
    if "server_settings" not in tables:
        op.create_table(
            "server_settings",
            sa.Column("name", sa.String(length=64), primary_key=True),
            sa.Column("value", sa.JSON(), nullable=False),
            _time("updated_at", nullable=False),
        )

    columns = _columns(_KEYS)
    with op.batch_alter_table(_KEYS) as table:
        if "tenant_id" not in columns:
            table.add_column(sa.Column("tenant_id", sa.Uuid(), nullable=True))
            table.create_foreign_key(
                "fk_user_api_key_tenant_id", "tenants", ["tenant_id"], ["id"], ondelete="CASCADE"
            )
        if "access" not in columns:
            table.add_column(sa.Column("access", sa.String(length=8), nullable=True))
        if "expires_at" not in columns:
            table.add_column(_time("expires_at"))

    if "connection_id" not in _columns(_CALLS):
        op.add_column(_CALLS, sa.Column("connection_id", sa.Uuid(), nullable=True))
    if _CALLS_INDEX not in _indexes(_CALLS):
        op.create_index(_CALLS_INDEX, _CALLS, ["connection_id", "created_at"])


def downgrade() -> None:
    if _CALLS_INDEX in _indexes(_CALLS):
        op.drop_index(_CALLS_INDEX, table_name=_CALLS)
    if "connection_id" in _columns(_CALLS):
        op.drop_column(_CALLS, "connection_id")
    # Without its limits a key could do more than was given: it ends instead.
    if "access" in _columns(_KEYS):
        op.execute(
            "DELETE FROM user_api_key WHERE tenant_id IS NOT NULL OR access IS NOT NULL "
            "OR expires_at IS NOT NULL"
        )
        with op.batch_alter_table(_KEYS) as table:
            table.drop_constraint("fk_user_api_key_tenant_id", type_="foreignkey")
            for column in ("tenant_id", "access", "expires_at"):
                table.drop_column(column)
    for table_name in _TABLES:
        if table_name in _tables():
            op.drop_table(table_name)
