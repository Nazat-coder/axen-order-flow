import json
from functools import lru_cache
from decimal import Decimal
from secrets import token_urlsafe
from typing import Annotated, Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "AXEN ORDER FLOW PRO"
    app_version: str = "0.1.0"
    app_env: str = "development"
    log_level: str = "INFO"
    database_url: str = "sqlite+aiosqlite:///./axen.db"
    redis_url: str = "redis://127.0.0.1:6379/0"
    market_data_shared_state_enabled: bool = False
    market_data_collector_lease_seconds: int = Field(default=30, ge=10, le=300)
    market_data_archive_retention_days: int = Field(default=7, ge=1, le=365)
    market_data_archive_batch_size: int = Field(default=250, ge=1, le=5_000)
    market_data_archive_queue_size: int = Field(default=20_000, ge=100, le=100_000)
    market_data_archive_flush_interval_seconds: float = Field(default=0.25, gt=0, le=10)
    jwt_secret: str = ""
    jwt_algorithm: str = "HS256"
    access_token_minutes: int = 30
    cors_origins: Annotated[list[str], NoDecode] = [
        "http://127.0.0.1:5173",
        "http://localhost:5173",
    ]
    live_trading_enabled: bool = False
    paper_trading_enabled: bool = True
    paper_initial_balance: Decimal = Field(default=Decimal("10000"), gt=0)
    max_order_notional: Decimal = Field(default=Decimal("1000"), gt=0)
    max_daily_loss: Decimal = Field(default=Decimal("500"), gt=0)
    max_open_positions: int = Field(default=10, ge=1, le=100)
    paper_fee_rate: Decimal = Field(default=Decimal("0.0004"), ge=0, lt=1)
    futures_initial_margin_rate: Decimal = Field(
        default=Decimal("0.1"), gt=0, le=1
    )
    mt5_connector_tokens: Annotated[list[str], NoDecode] = []
    spot_rest_base: str = "https://data-api.binance.vision"
    futures_rest_base: str = "https://fapi.binance.com"
    spot_ws_base: str = "wss://stream.binance.com:9443"
    futures_ws_base: str = "wss://fstream.binance.com"
    market_symbols: list[str] = [
        "BTCUSDT",
        "ETHUSDT",
        "SOLUSDT",
        "BNBUSDT",
        "XRPUSDT",
        "DOGEUSDT",
        "ADAUSDT",
        "TRXUSDT",
        "LINKUSDT",
        "AVAXUSDT",
        "DOTUSDT",
        "LTCUSDT",
    ]
    futures_only_symbols: list[str] = ["XAUUSDT"]

    @field_validator("mt5_connector_tokens", mode="before")
    @classmethod
    def parse_mt5_connector_tokens(cls, value: str | list[str]) -> list[str]:
        if isinstance(value, str):
            stripped = value.strip()
            if stripped.startswith("["):
                return json.loads(stripped)
            return [token.strip() for token in stripped.split(",") if token.strip()]
        return value

    @field_validator("cors_origins", mode="before")
    @classmethod
    def parse_cors_origins(cls, value: str | list[str]) -> list[str]:
        if isinstance(value, str):
            stripped = value.strip()
            if stripped.startswith("["):
                return json.loads(stripped)
            return [origin.strip() for origin in stripped.split(",") if origin.strip()]
        return value

    @model_validator(mode="before")
    @classmethod
    def validate_jwt_secret(cls, values: dict) -> dict:
        app_env = str(values.get("app_env", "development")).lower()
        secret = values.get("jwt_secret")
        insecure_values = {
            "",
            "replace-with-at-least-32-random-characters",
            "replace-this-development-secret-before-use",
            "change-me",
        }
        if secret is None or str(secret).strip() in insecure_values:
            if app_env in {"development", "test"}:
                values["jwt_secret"] = token_urlsafe(48)
                return values
            raise ValueError("JWT_SECRET must be set to a strong, persistent secret")
        if len(str(secret)) < 32:
            raise ValueError("JWT_SECRET must contain at least 32 characters")
        return values

    def symbols_for_market(self, market: Literal["spot", "futures"]) -> list[str]:
        symbols = list(self.market_symbols)
        if market == "futures":
            symbols.extend(self.futures_only_symbols)
        return symbols


@lru_cache
def get_settings() -> Settings:
    return Settings()
