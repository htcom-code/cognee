"""Add account approval, team join requests and their history

Revision ID: a7d4e1c9b382
Revises: e3c9a6f1d425
Create Date: 2026-12-25 00:00:03.000000

``users.account_status`` (model in ``cognee/modules/users/models/User.py``) is empty for the
accounts there are, which means approved. ``team_join_requests`` and ``access_events`` start
empty. Nothing else changes: who becomes the first administrator is decided when the server
starts with ACCOUNT_APPROVAL on (``cognee/modules/users/approval/administrators.py``).

A trigger refuses to change or delete a row of ``access_events``.

Idempotent: a column, table or trigger is made only when it is missing.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a7d4e1c9b382"
down_revision: str | None = "e3c9a6f1d425"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_REFUSAL = "The history of requests and decisions cannot be changed"


def _tables() -> set[str]:
    return set(sa.inspect(op.get_bind()).get_table_names())


def _has_status() -> bool:
    columns = sa.inspect(op.get_bind()).get_columns("users")
    return "account_status" in {column["name"] for column in columns}


def _protect_history() -> None:
    if op.get_bind().dialect.name == "postgresql":
        op.execute(
            "CREATE OR REPLACE FUNCTION cognee_refuse_history_change() RETURNS trigger AS $$ "
            f"BEGIN RAISE EXCEPTION '{_REFUSAL}'; END; $$ LANGUAGE plpgsql"
        )
        op.execute("DROP TRIGGER IF EXISTS access_events_append_only ON access_events")
        op.execute(
            "CREATE TRIGGER access_events_append_only "
            "BEFORE UPDATE OR DELETE OR TRUNCATE ON access_events "
            "FOR EACH STATEMENT EXECUTE FUNCTION cognee_refuse_history_change()"
        )
        return
    for change in ("UPDATE", "DELETE"):
        op.execute(
            f"CREATE TRIGGER IF NOT EXISTS access_events_no_{change.lower()} "
            f"BEFORE {change} ON access_events BEGIN SELECT RAISE(ABORT, '{_REFUSAL}'); END"
        )


def upgrade() -> None:
    if not _has_status():
        op.add_column("users", sa.Column("account_status", sa.String(length=16), nullable=True))

    tables = _tables()
    if "team_join_requests" not in tables:
        op.create_table(
            "team_join_requests",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column(
                "user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
            ),
            sa.Column(
                "tenant_id",
                sa.Uuid(),
                sa.ForeignKey("tenants.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("state", sa.String(length=16), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("message", sa.Text(), nullable=True),
            sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("reason", sa.Text(), nullable=True),
        )
        op.create_index(
            "ix_team_join_requests_tenant_id", "team_join_requests", ["tenant_id"], unique=False
        )
        op.create_index(
            "uq_team_join_requests_waiting",
            "team_join_requests",
            ["user_id", "tenant_id"],
            unique=True,
            sqlite_where=sa.text("state = 'waiting'"),
            postgresql_where=sa.text("state = 'waiting'"),
        )
    if "access_events" not in tables:
        op.create_table(
            "access_events",
            sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("action", sa.String(length=32), nullable=False),
            sa.Column("user_id", sa.Uuid(), nullable=True),
            sa.Column("user_email", sa.String(), nullable=True),
            sa.Column("actor_id", sa.Uuid(), nullable=True),
            sa.Column("actor_email", sa.String(), nullable=True),
            sa.Column("tenant_id", sa.Uuid(), nullable=True),
            sa.Column("team_name", sa.String(), nullable=True),
            sa.Column("access", sa.String(length=8), nullable=True),
            sa.Column("reason", sa.Text(), nullable=True),
            sa.Column("via", sa.String(length=8), nullable=False),
        )
        op.create_index("ix_access_events_tenant_id", "access_events", ["tenant_id"])
        op.create_index("ix_access_events_user_id", "access_events", ["user_id"])
    _protect_history()


def downgrade() -> None:
    """Drops the requests and the history. Waiting and rejected accounts stay inactive."""
    tables = _tables()
    if "access_events" in tables:
        op.drop_table("access_events")
    if op.get_bind().dialect.name == "postgresql":
        op.execute("DROP FUNCTION IF EXISTS cognee_refuse_history_change()")
    if "team_join_requests" in tables:
        op.drop_table("team_join_requests")
    if _has_status():
        with op.batch_alter_table("users") as batch_op:
            batch_op.drop_column("account_status")
