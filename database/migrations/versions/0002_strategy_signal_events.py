"""Persist strategy signal event state and payloads.

Revision ID: 0002_strategy_signal_events
Revises: 0001_initial
"""

from uuid import uuid4

from alembic import op
import sqlalchemy as sa


revision = "0002_strategy_signal_events"
down_revision = "0001_initial"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "strategy_signals",
        sa.Column("signal_id", sa.String(36), nullable=True),
    )
    connection = op.get_bind()
    signal_table = sa.table(
        "strategy_signals",
        sa.column("id", sa.BigInteger()),
        sa.column("signal_id", sa.String(36)),
    )
    rows = connection.execute(
        sa.select(signal_table.c.id).where(signal_table.c.signal_id.is_(None))
    )
    for row in rows:
        connection.execute(
            signal_table.update()
            .where(signal_table.c.id == row.id)
            .values(signal_id=str(uuid4()))
        )
    with op.batch_alter_table("strategy_signals") as batch:
        batch.alter_column("signal_id", nullable=False)
    op.add_column(
        "strategy_signals",
        sa.Column(
            "status",
            sa.String(24),
            nullable=False,
            server_default="confirmed",
        ),
    )
    op.add_column(
        "strategy_signals",
        sa.Column(
            "payload",
            sa.JSON(),
            nullable=False,
            server_default=sa.text("'{}'"),
        ),
    )
    op.add_column(
        "strategy_signals",
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "strategy_signals",
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    op.create_index(
        "ix_strategy_signals_version",
        "strategy_signals",
        ["strategy_version_id"],
    )
    op.create_index(
        "uq_strategy_signal_signal_id",
        "strategy_signals",
        ["signal_id"],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index("uq_strategy_signal_signal_id", table_name="strategy_signals")
    op.drop_index("ix_strategy_signals_version", table_name="strategy_signals")
    op.drop_column("strategy_signals", "updated_at")
    op.drop_column("strategy_signals", "expires_at")
    op.drop_column("strategy_signals", "payload")
    op.drop_column("strategy_signals", "status")
    op.drop_column("strategy_signals", "signal_id")
