"""Add sign-ups

Revision ID: c8f3d1b6e4a2
Revises: b7e2c9a4d1f6
Create Date: 2026-12-27 00:00:00.000000

Who wants an account and has not confirmed the address yet. Idempotent: the table is made or
dropped only when the inspector says so.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c8f3d1b6e4a2"
down_revision: str | None = "b7e2c9a4d1f6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _has_table() -> bool:
    return "sign_ups" in sa.inspect(op.get_bind()).get_table_names()


def upgrade() -> None:
    if _has_table():
        return
    op.create_table(
        "sign_ups",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("email", sa.String(length=320), nullable=False, unique=True),
        sa.Column("hashed_password", sa.String(length=1024), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False, unique=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_sign_ups_expires_at", "sign_ups", ["expires_at"])


def downgrade() -> None:
    if _has_table():
        op.drop_table("sign_ups")
