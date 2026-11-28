"""Persist revoked JWT identifiers.

Revision ID: 0003_revoked_access_tokens
Revises: 0002_strategy_signal_events
"""

from alembic import op
import sqlalchemy as sa


revision = "0003_revoked_access_tokens"
down_revision = "0002_strategy_signal_events"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "revoked_tokens",
        sa.Column("jti", sa.String(length=64), primary_key=True),
        sa.Column("expires_at_epoch", sa.BigInteger(), nullable=False),
        sa.Column(
            "revoked_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    op.create_index(
        "ix_revoked_tokens_expires_at_epoch",
        "revoked_tokens",
        ["expires_at_epoch"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_revoked_tokens_expires_at_epoch",
        table_name="revoked_tokens",
    )
    op.drop_table("revoked_tokens")
