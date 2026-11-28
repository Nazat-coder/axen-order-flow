"""Add MT5 broker and market-data persistence.

Revision ID: 0004_mt5_market_data
Revises: 0003_revoked_access_tokens
"""

from alembic import op
import sqlalchemy as sa


revision = "0004_mt5_market_data"
down_revision = "0003_revoked_access_tokens"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "broker_connections",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("broker_id", sa.String(32), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("terminal_id", sa.String(100), nullable=False),
        sa.Column("connector_token_id", sa.String(64), nullable=False, server_default=""),
        sa.Column("server", sa.String(255), nullable=False, server_default=""),
        sa.Column("account_masked", sa.String(32), nullable=False, server_default=""),
        sa.Column("status", sa.String(32), nullable=False, server_default="disconnected"),
        sa.Column("last_success_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("metadata", sa.JSON(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_broker_connections_broker_id", "broker_connections", ["broker_id"])

    op.create_table(
        "canonical_instruments",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("canonical_id", sa.String(64), nullable=False),
        sa.Column("display_name", sa.String(128), nullable=False),
        sa.Column("asset_class", sa.String(32), nullable=False),
        sa.Column("base_currency", sa.String(16), nullable=True),
        sa.Column("quote_currency", sa.String(16), nullable=True),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("canonical_id", name="uq_canonical_instrument_id"),
    )

    op.create_table(
        "broker_symbol_mappings",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("broker_connection_id", sa.String(36), sa.ForeignKey("broker_connections.id"), nullable=False),
        sa.Column("canonical_instrument_id", sa.Integer(), sa.ForeignKey("canonical_instruments.id"), nullable=False),
        sa.Column("broker_symbol", sa.String(64), nullable=False),
        sa.Column("digits", sa.Integer(), nullable=True),
        sa.Column("point", sa.Numeric(32, 16), nullable=True),
        sa.Column("tick_size", sa.Numeric(32, 16), nullable=True),
        sa.Column("contract_size", sa.Numeric(32, 16), nullable=True),
        sa.Column("metadata_json", sa.JSON(), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("broker_connection_id", "broker_symbol", name="uq_broker_symbol_mapping"),
    )

    op.create_table(
        "market_ticks",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("broker_connection_id", sa.String(36), sa.ForeignKey("broker_connections.id"), nullable=False),
        sa.Column("broker_symbol", sa.String(64), nullable=False),
        sa.Column("bid", sa.Numeric(32, 16), nullable=False),
        sa.Column("ask", sa.Numeric(32, 16), nullable=False),
        sa.Column("last", sa.Numeric(32, 16), nullable=True),
        sa.Column("volume", sa.BigInteger(), nullable=True),
        sa.Column("volume_real", sa.Numeric(32, 16), nullable=True),
        sa.Column("source_timestamp", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ingestion_timestamp", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("source_metadata", sa.JSON(), nullable=True),
        sa.UniqueConstraint(
            "broker_connection_id",
            "broker_symbol",
            "source_timestamp",
            "bid",
            "ask",
            name="uq_market_tick_source",
        ),
    )
    op.create_index("ix_market_ticks_broker_connection_id", "market_ticks", ["broker_connection_id"])
    op.create_index("ix_market_ticks_broker_symbol", "market_ticks", ["broker_symbol"])

    op.create_table(
        "market_bars",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("broker_connection_id", sa.String(36), sa.ForeignKey("broker_connections.id"), nullable=False),
        sa.Column("broker_symbol", sa.String(64), nullable=False),
        sa.Column("timeframe", sa.String(8), nullable=False),
        sa.Column("open", sa.Numeric(32, 16), nullable=False),
        sa.Column("high", sa.Numeric(32, 16), nullable=False),
        sa.Column("low", sa.Numeric(32, 16), nullable=False),
        sa.Column("close", sa.Numeric(32, 16), nullable=False),
        sa.Column("tick_volume", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("real_volume", sa.Numeric(32, 16), nullable=True),
        sa.Column("source_timestamp", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ingestion_timestamp", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("source_metadata", sa.JSON(), nullable=True),
        sa.UniqueConstraint(
            "broker_connection_id",
            "broker_symbol",
            "timeframe",
            "source_timestamp",
            name="uq_market_bar_source",
        ),
    )
    op.create_index("ix_market_bars_broker_connection_id", "market_bars", ["broker_connection_id"])
    op.create_index("ix_market_bars_broker_symbol", "market_bars", ["broker_symbol"])

    op.create_table(
        "market_depth_snapshots",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("broker_connection_id", sa.String(36), sa.ForeignKey("broker_connections.id"), nullable=False),
        sa.Column("broker_symbol", sa.String(64), nullable=False),
        sa.Column("source_timestamp", sa.DateTime(timezone=True), nullable=False),
        sa.Column("depth", sa.JSON(), nullable=False),
        sa.Column("ingestion_timestamp", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("source_metadata", sa.JSON(), nullable=True),
    )
    op.create_index("ix_market_depth_snapshots_broker_connection_id", "market_depth_snapshots", ["broker_connection_id"])
    op.create_index("ix_market_depth_snapshots_broker_symbol", "market_depth_snapshots", ["broker_symbol"])


def downgrade() -> None:
    op.drop_index("ix_market_depth_snapshots_broker_symbol", table_name="market_depth_snapshots")
    op.drop_index("ix_market_depth_snapshots_broker_connection_id", table_name="market_depth_snapshots")
    op.drop_table("market_depth_snapshots")
    op.drop_index("ix_market_bars_broker_symbol", table_name="market_bars")
    op.drop_index("ix_market_bars_broker_connection_id", table_name="market_bars")
    op.drop_table("market_bars")
    op.drop_index("ix_market_ticks_broker_symbol", table_name="market_ticks")
    op.drop_index("ix_market_ticks_broker_connection_id", table_name="market_ticks")
    op.drop_table("market_ticks")
    op.drop_table("broker_symbol_mappings")
    op.drop_table("canonical_instruments")
    op.drop_index("ix_broker_connections_broker_id", table_name="broker_connections")
    op.drop_table("broker_connections")
