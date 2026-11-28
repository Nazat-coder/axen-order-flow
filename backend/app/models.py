from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    JSON,
    BigInteger,
    Numeric,
    String,
    TypeDecorator,
    UniqueConstraint,
)
from sqlalchemy.ext.asyncio import AsyncAttrs
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

ID_TYPE = BigInteger().with_variant(Integer, "sqlite")


class Base(AsyncAttrs, DeclarativeBase):
    pass


def utcnow() -> datetime:
    return datetime.now(UTC)


class ExactDecimal(TypeDecorator[Decimal]):
    impl = String
    cache_ok = True

    def process_bind_param(self, value: Decimal | None, dialect) -> str | None:
        if value is None:
            return None
        return format(Decimal(str(value)).normalize(), "f")

    def process_result_value(self, value: str | None, dialect) -> Decimal | None:
        return Decimal(value) if value is not None else None


class Role(Base):
    __tablename__ = "roles"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    users: Mapped[list["User"]] = relationship(back_populates="role")


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    role_id: Mapped[int] = mapped_column(ForeignKey("roles.id"), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
    )

    role: Mapped[Role] = relationship(back_populates="users")
    audit_logs: Mapped[list["AuditLog"]] = relationship(back_populates="user")


class RevokedToken(Base):
    __tablename__ = "revoked_tokens"

    jti: Mapped[str] = mapped_column(String(64), primary_key=True)
    expires_at_epoch: Mapped[int] = mapped_column(BigInteger, nullable=False, index=True)
    revoked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    action: Mapped[str] = mapped_column(String(128), nullable=False)
    resource: Mapped[str | None] = mapped_column(String(128), nullable=True)
    audit_metadata: Mapped[dict | None] = mapped_column("metadata", JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    user: Mapped[User | None] = relationship(back_populates="audit_logs")


class Symbol(Base):
    __tablename__ = "symbols"
    __table_args__ = (
        UniqueConstraint("exchange", "market", "symbol", name="uq_symbol_exchange_market"),
    )

    id: Mapped[int] = mapped_column(ID_TYPE, primary_key=True, autoincrement=True)
    exchange: Mapped[str] = mapped_column(String(32), nullable=False)
    market: Mapped[str] = mapped_column(String(16), nullable=False)
    symbol: Mapped[str] = mapped_column(String(32), nullable=False)
    base_asset: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    quote_asset: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    price_precision: Mapped[int] = mapped_column(Integer, nullable=False, default=8)
    quantity_precision: Mapped[int] = mapped_column(Integer, nullable=False, default=8)


class Strategy(Base):
    __tablename__ = "strategies"

    id: Mapped[int] = mapped_column(ID_TYPE, primary_key=True, autoincrement=True)
    owner_id: Mapped[int] = mapped_column(ID_TYPE, ForeignKey("users.id"), nullable=False)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="disabled", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class StrategyVersion(Base):
    __tablename__ = "strategy_versions"
    __table_args__ = (
        UniqueConstraint("strategy_id", "version", name="uq_strategy_version"),
    )

    id: Mapped[int] = mapped_column(ID_TYPE, primary_key=True, autoincrement=True)
    strategy_id: Mapped[int] = mapped_column(
        ID_TYPE, ForeignKey("strategies.id"), nullable=False, index=True
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    definition: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class StrategySignal(Base):
    __tablename__ = "strategy_signals"

    id: Mapped[int] = mapped_column(ID_TYPE, primary_key=True, autoincrement=True)
    strategy_version_id: Mapped[int] = mapped_column(
        ID_TYPE, ForeignKey("strategy_versions.id"), nullable=False, index=True
    )
    symbol_id: Mapped[int] = mapped_column(ID_TYPE, ForeignKey("symbols.id"), nullable=False)
    signal: Mapped[str] = mapped_column(String(32), nullable=False)
    strength: Mapped[Decimal | None] = mapped_column(Numeric(8, 6), nullable=True)
    idempotency_key: Mapped[str] = mapped_column(String(128), nullable=False, unique=True)
    signal_id: Mapped[str] = mapped_column(String(36), nullable=False, unique=True)
    status: Mapped[str] = mapped_column(String(24), default="confirmed", nullable=False)
    payload: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class PaperAccount(Base):
    __tablename__ = "paper_accounts"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    balance: Mapped[Decimal] = mapped_column(
        ExactDecimal(64), default=Decimal("10000"), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class PaperOrder(Base):
    __tablename__ = "paper_orders"
    __table_args__ = (
        UniqueConstraint("user_id", "client_order_id", name="uq_paper_order_client_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    client_order_id: Mapped[str] = mapped_column(String(36), nullable=False)
    market: Mapped[str] = mapped_column(String(16), nullable=False)
    symbol: Mapped[str] = mapped_column(String(32), nullable=False)
    side: Mapped[str] = mapped_column(String(8), nullable=False)
    quantity: Mapped[Decimal] = mapped_column(ExactDecimal(64), nullable=False)
    fill_price: Mapped[Decimal] = mapped_column(ExactDecimal(64), nullable=False)
    fee: Mapped[Decimal] = mapped_column(ExactDecimal(64), nullable=False)
    realized_pnl: Mapped[Decimal] = mapped_column(ExactDecimal(64), nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="filled", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class PaperPosition(Base):
    __tablename__ = "paper_positions"
    __table_args__ = (
        UniqueConstraint("user_id", "market", "symbol", name="uq_paper_position_symbol"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    market: Mapped[str] = mapped_column(String(16), nullable=False)
    symbol: Mapped[str] = mapped_column(String(32), nullable=False)
    quantity: Mapped[Decimal] = mapped_column(
        ExactDecimal(64), default=Decimal("0"), nullable=False
    )
    entry_price: Mapped[Decimal] = mapped_column(
        ExactDecimal(64), default=Decimal("0"), nullable=False
    )
    realized_pnl: Mapped[Decimal] = mapped_column(
        ExactDecimal(64), default=Decimal("0"), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class TradingControl(Base):
    __tablename__ = "trading_controls"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    kill_switch_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class RiskEvent(Base):
    __tablename__ = "risk_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), index=True)
    code: Mapped[str] = mapped_column(String(64), nullable=False)
    message: Mapped[str] = mapped_column(String(255), nullable=False)
    event_metadata: Mapped[dict | None] = mapped_column("metadata", JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class BrokerConnection(Base):
    __tablename__ = "broker_connections"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    broker_id: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    terminal_id: Mapped[str] = mapped_column(String(100), nullable=False)
    connector_token_id: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    server: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    account_masked: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="disconnected")
    last_success_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    health_metadata: Mapped[dict | None] = mapped_column("metadata", JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
    )


class CanonicalInstrument(Base):
    __tablename__ = "canonical_instruments"
    __table_args__ = (
        UniqueConstraint("canonical_id", name="uq_canonical_instrument_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    canonical_id: Mapped[str] = mapped_column(String(64), nullable=False)
    display_name: Mapped[str] = mapped_column(String(128), nullable=False)
    asset_class: Mapped[str] = mapped_column(String(32), nullable=False)
    base_currency: Mapped[str | None] = mapped_column(String(16), nullable=True)
    quote_currency: Mapped[str | None] = mapped_column(String(16), nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class BrokerSymbolMapping(Base):
    __tablename__ = "broker_symbol_mappings"
    __table_args__ = (
        UniqueConstraint(
            "broker_connection_id",
            "broker_symbol",
            name="uq_broker_symbol_mapping",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    broker_connection_id: Mapped[str] = mapped_column(
        ForeignKey("broker_connections.id"),
        nullable=False,
    )
    canonical_instrument_id: Mapped[int] = mapped_column(
        ForeignKey("canonical_instruments.id"),
        nullable=False,
    )
    broker_symbol: Mapped[str] = mapped_column(String(64), nullable=False)
    digits: Mapped[int | None] = mapped_column(Integer, nullable=True)
    point: Mapped[Decimal | None] = mapped_column(Numeric(32, 16), nullable=True)
    tick_size: Mapped[Decimal | None] = mapped_column(Numeric(32, 16), nullable=True)
    contract_size: Mapped[Decimal | None] = mapped_column(Numeric(32, 16), nullable=True)
    metadata_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
    )


class MarketTick(Base):
    __tablename__ = "market_ticks"
    __table_args__ = (
        UniqueConstraint(
            "broker_connection_id",
            "broker_symbol",
            "source_timestamp",
            "bid",
            "ask",
            name="uq_market_tick_source",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    broker_connection_id: Mapped[str] = mapped_column(
        ForeignKey("broker_connections.id"),
        nullable=False,
        index=True,
    )
    broker_symbol: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    bid: Mapped[Decimal] = mapped_column(Numeric(32, 16), nullable=False)
    ask: Mapped[Decimal] = mapped_column(Numeric(32, 16), nullable=False)
    last: Mapped[Decimal | None] = mapped_column(Numeric(32, 16), nullable=True)
    volume: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    volume_real: Mapped[Decimal | None] = mapped_column(Numeric(32, 16), nullable=True)
    source_timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ingestion_timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    source_metadata: Mapped[dict | None] = mapped_column(JSON, nullable=True)


class MarketBar(Base):
    __tablename__ = "market_bars"
    __table_args__ = (
        UniqueConstraint(
            "broker_connection_id",
            "broker_symbol",
            "timeframe",
            "source_timestamp",
            name="uq_market_bar_source",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    broker_connection_id: Mapped[str] = mapped_column(
        ForeignKey("broker_connections.id"),
        nullable=False,
        index=True,
    )
    broker_symbol: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    timeframe: Mapped[str] = mapped_column(String(8), nullable=False)
    open: Mapped[Decimal] = mapped_column(Numeric(32, 16), nullable=False)
    high: Mapped[Decimal] = mapped_column(Numeric(32, 16), nullable=False)
    low: Mapped[Decimal] = mapped_column(Numeric(32, 16), nullable=False)
    close: Mapped[Decimal] = mapped_column(Numeric(32, 16), nullable=False)
    tick_volume: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    real_volume: Mapped[Decimal | None] = mapped_column(Numeric(32, 16), nullable=True)
    source_timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ingestion_timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    source_metadata: Mapped[dict | None] = mapped_column(JSON, nullable=True)


class MarketDepthSnapshot(Base):
    __tablename__ = "market_depth_snapshots"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    broker_connection_id: Mapped[str] = mapped_column(
        ForeignKey("broker_connections.id"),
        nullable=False,
        index=True,
    )
    broker_symbol: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    source_timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    depth: Mapped[dict] = mapped_column(JSON, nullable=False)
    ingestion_timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    source_metadata: Mapped[dict | None] = mapped_column(JSON, nullable=True)


class MarketDataEvent(Base):
    __tablename__ = "market_data_events"
    __table_args__ = (
        UniqueConstraint(
            "provider",
            "market",
            "symbol",
            "event_type",
            "event_key",
            name="uq_market_data_event_identity",
        ),
        Index(
            "ix_market_data_events_market_symbol_time",
            "market",
            "symbol",
            "received_at",
        ),
    )

    id: Mapped[int] = mapped_column(ID_TYPE, primary_key=True, autoincrement=True)
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    market: Mapped[str] = mapped_column(String(16), nullable=False)
    symbol: Mapped[str] = mapped_column(String(32), nullable=False)
    event_type: Mapped[str] = mapped_column(String(32), nullable=False)
    event_key: Mapped[str] = mapped_column(String(128), nullable=False)
    source_timestamp_ms: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    sequence_start: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    sequence_end: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
        index=True,
    )
    payload: Mapped[dict] = mapped_column(JSON, nullable=False)
