CREATE EXTENSION IF NOT EXISTS timescaledb;

CREATE TABLE IF NOT EXISTS market_trades (
    time TIMESTAMPTZ NOT NULL,
    exchange_id INTEGER NOT NULL,
    symbol_id BIGINT NOT NULL,
    exchange_trade_id TEXT,
    price NUMERIC(38, 12) NOT NULL,
    quantity NUMERIC(38, 12) NOT NULL,
    is_buyer_maker BOOLEAN NOT NULL
);

SELECT create_hypertable('market_trades', 'time', if_not_exists => TRUE);
CREATE INDEX IF NOT EXISTS ix_market_trades_symbol_time
    ON market_trades (symbol_id, time DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_market_trades_exchange_id
    ON market_trades (exchange_id, exchange_trade_id);

CREATE TABLE IF NOT EXISTS market_klines (
    time TIMESTAMPTZ NOT NULL,
    exchange_id INTEGER NOT NULL,
    symbol_id BIGINT NOT NULL,
    interval TEXT NOT NULL,
    open NUMERIC(38, 12) NOT NULL,
    high NUMERIC(38, 12) NOT NULL,
    low NUMERIC(38, 12) NOT NULL,
    close NUMERIC(38, 12) NOT NULL,
    volume NUMERIC(38, 12) NOT NULL,
    quote_volume NUMERIC(38, 12) NOT NULL
);

SELECT create_hypertable('market_klines', 'time', if_not_exists => TRUE);
