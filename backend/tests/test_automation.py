from decimal import Decimal

from app.ai_analytics import MarketFeatures, analyze_market
from app.automation import (
    StrategyDefinition,
    StrategySide,
    backtest_ma,
    generate_ma_signals,
)


def test_ma_signals_flip_from_short_to_long() -> None:
    closes = [Decimal(str(value)) for value in [100, 101, 103, 102, 104, 107]]
    signals = generate_ma_signals(closes, 2, 3)
    assert StrategySide.LONG in signals
    assert len(signals) == len(closes)


def test_backtest_reproducible_metrics() -> None:
    timestamps = [1000 * index for index in range(1, 13)]
    closes = [Decimal(str(value)) for value in [100, 101, 102, 103, 102, 101, 100, 99, 101, 103, 105, 106]]
    definition = StrategyDefinition(
        name="Test Crossover",
        fast_period=2,
        slow_period=3,
        stop_loss_percent=Decimal("5"),
        take_profit_percent=Decimal("10"),
    )
    first = backtest_ma(timestamps, closes, definition)
    second = backtest_ma(timestamps, closes, definition)

    assert first == second
    assert first["trade_count"] >= 0
    assert len(first["equity_curve"]) == len(closes)


def test_backtest_enters_after_signal_bar_and_accounts_for_costs() -> None:
    timestamps = [index * 28_800 for index in range(1, 7)]
    opens = [Decimal(str(value)) for value in [100, 100, 100, 100, 120, 125]]
    highs = [Decimal(str(value)) for value in [100, 100, 100, 110, 120, 130]]
    lows = [Decimal(str(value)) for value in [100, 100, 100, 100, 120, 125]]
    closes = [Decimal(str(value)) for value in [100, 100, 100, 110, 120, 130]]
    definition = StrategyDefinition(
        name="Delayed entry",
        fast_period=2,
        slow_period=3,
        stop_loss_percent=Decimal("5"),
        take_profit_percent=Decimal("100"),
    )
    result = backtest_ma(
        timestamps,
        closes,
        definition,
        opens=opens,
        highs=highs,
        lows=lows,
        commission_rate=Decimal("0.001"),
        slippage_bps=Decimal("5"),
        funding_rate_bps_per_8h=Decimal("10"),
        risk_percent=Decimal("1"),
        apply_funding=True,
    )
    trade = result["trades"][0]
    assert trade["entry_time"] == timestamps[4]
    assert trade["fees"] != "0"
    assert Decimal(trade["funding_cost"]) > 0
    assert Decimal(trade["net_pnl"]) < Decimal(trade["gross_pnl"])
    assert "profit_factor" in result and "sortino_ratio" in result


def test_spot_backtest_never_opens_short_positions() -> None:
    timestamps = [index * 60 for index in range(1, 13)]
    closes = [Decimal(str(value)) for value in [100, 102, 104, 100, 98, 96, 100, 104, 108, 104, 100, 96]]
    definition = StrategyDefinition(
        name="Spot only",
        fast_period=2,
        slow_period=3,
        stop_loss_percent=Decimal("10"),
        take_profit_percent=Decimal("20"),
    )
    result = backtest_ma(timestamps, closes, definition, allow_short=False)
    assert all(trade["side"] == "long" for trade in result["trades"])


def test_stop_loss_validation() -> None:
    definition = StrategyDefinition(
        name="Invalid",
        fast_period=2,
        slow_period=5,
        stop_loss_percent=Decimal("0"),
        take_profit_percent=Decimal("4"),
    )
    try:
        definition.validate()
    except ValueError as exc:
        assert "stop_loss_percent" in str(exc)
    else:
        raise AssertionError("Zero stop loss was accepted")


def test_ai_analysis_is_explainable_and_bounded() -> None:
    result = analyze_market(
        MarketFeatures(
            price_change_percent=Decimal("10"),
            delta_ratio=Decimal("0.5"),
            imbalance=Decimal("0.8"),
        )
    )
    assert result["model"] == "transparent-rule-baseline-v1"
    assert result["bias"] == "bullish"
    assert result["probability"] is None
    assert Decimal(result["score"]) <= Decimal("1")
    assert len(result["contributors"]) == 3
