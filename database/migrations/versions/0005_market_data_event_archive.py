"""Add a deduplicated market-data event archive.

Revision ID: 0005_market_data_event_archive
Revises: 0004_mt5_market_data
"""

from alembic import op
import sqlalchemy as sa


revision = "0005_market_data_event_archive"
down_revision = "0004_mt5_market_data"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "market_data_events",
        sa.Column("id", sa.BigInteger().with_variant(sa.Integer(), "sqlite"), primary_key=True, autoincrement=True),
        sa.Column("provider", sa.String(length=32), nullable=False),
        sa.Column("market", sa.String(length=16), nullable=False),
        sa.Column("symbol", sa.String(length=32), nullable=False),
        sa.Column("event_type", sa.String(length=32), nullable=False),
        sa.Column("event_key", sa.String(length=128), nullable=False),
        sa.Column("source_timestamp_ms", sa.BigInteger(), nullable=True),
        sa.Column("sequence_start", sa.BigInteger(), nullable=True),
        sa.Column("sequence_end", sa.BigInteger(), nullable=True),
        sa.Column(
            "received_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.UniqueConstraint(
            "provider",
            "market",
            "symbol",
            "event_type",
            "event_key",
            name="uq_market_data_event_identity",
        ),
    )
    op.create_index(
        "ix_market_data_events_received_at",
        "market_data_events",
        ["received_at"],
    )
    op.create_index(
        "ix_market_data_events_market_symbol_time",
        "market_data_events",
        ["market", "symbol", "received_at"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_market_data_events_market_symbol_time",
        table_name="market_data_events",
    )
    op.drop_index(
        "ix_market_data_events_received_at",
        table_name="market_data_events",
    )
    op.drop_table("market_data_events")
