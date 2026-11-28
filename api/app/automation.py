from dataclasses import dataclass
from decimal import Decimal
from enum import Enum
from typing import Literal


class StrategySide(str, Enum):
    LONG = "long"
    SHORT = "short"
    FLAT = "flat"


@dataclass(frozen=True)
class StrategyDefinition:
    name: str
    fast_period: int
    slow_period: int
    stop_loss_percent: Decimal
    take_profit_percent: Decimal

    def validate(self) -> None:
        if not 1 <= self.fast_period < self.slow_period:
            raise ValueError("fast_period must be positive and below slow_period")
        if not (Decimal("0") < self.stop_loss_percent <= Decimal("100")):
            raise ValueError("stop_loss_percent must be between 0 and 100")
        if not (Decimal("0") < self.take_profit_percent <= Decimal("100")):
            raise ValueError("take_profit_percent must be between 0 and 100")


def moving_average(values: list[Decimal], period: int) -> list[Decimal | None]:
    if period < 1:
        raise ValueError("period must be positive")
    output: list[Decimal | None] = [None] * len(values)
    for index in range(period - 1, len(values)):
        output[index] = sum(values[index - period + 1:index + 1], Decimal(0)) / Decimal(period)
    return output


def generate_ma_signals(
    closes: list[Decimal],
    fast_period: int,
    slow_period: int,
) -> list[StrategySide]:
    if fast_period >= slow_period:
        raise ValueError("fast_period must be below slow_period")
    fast = moving_average(closes, fast_period)
    slow = moving_average(closes, slow_period)
    signals: list[StrategySide] = [StrategySide.FLAT] * len(closes)
    previous: StrategySide = StrategySide.FLAT
    for index in range(len(closes)):
        if fast[index] is None or slow[index] is None:
            continue
        if fast[index] > slow[index]:
            side = StrategySide.LONG
        elif fast[index] < slow[index]:
            side = StrategySide.SHORT
        else:
            side = previous
        signals[index] = side
        previous = side
    return signals


@dataclass
class BacktestTrade:
    entry_time: int
    exit_time: int
    side: StrategySide
    entry_price: Decimal
    exit_price: Decimal
    return_percent: Decimal
    exit_reason: Literal["signal", "stop_loss", "take_profit", "end"]
    gross_pnl: Decimal
    net_pnl: Decimal
    fees: Decimal
    funding_cost: Decimal
    r_multiple: Decimal


def backtest_ma(
    timestamps: list[int],
    closes: list[Decimal],
    definition: StrategyDefinition,
    initial_capital: Decimal = Decimal("10000"),
    *,
    opens: list[Decimal] | None = None,
    highs: list[Decimal] | None = None,
    lows: list[Decimal] | None = None,
    commission_rate: Decimal = Decimal("0.0004"),
    slippage_bps: Decimal = Decimal("2"),
    funding_rate_bps_per_8h: Decimal = Decimal("0"),
    risk_percent: Decimal = Decimal("1"),
    apply_funding: bool = False,
    allow_short: bool = True,
) -> dict:
    definition.validate()
    if len(timestamps) != len(closes) or len(closes) < definition.slow_period:
        raise ValueError("timestamp and close arrays must match and cover slow_period")
    if opens is not None and len(opens) != len(closes):
        raise ValueError("open and close arrays must have the same length")
    if highs is not None and len(highs) != len(closes):
        raise ValueError("high and close arrays must have the same length")
    if lows is not None and len(lows) != len(closes):
        raise ValueError("low and close arrays must have the same length")
    if initial_capital <= 0:
        raise ValueError("initial_capital must be positive")
    if not Decimal("0") <= commission_rate < Decimal("1"):
        raise ValueError("commission_rate must be between 0 and 1")
    if not Decimal("0") <= slippage_bps <= Decimal("1000"):
        raise ValueError("slippage_bps must be between 0 and 1000")
    if not Decimal("-1000") <= funding_rate_bps_per_8h <= Decimal("1000"):
        raise ValueError("funding_rate_bps_per_8h must be between -1000 and 1000")
    if not Decimal("0") < risk_percent <= Decimal("100"):
        raise ValueError("risk_percent must be between 0 and 100")
    if any(price <= 0 for price in closes):
        raise ValueError("close prices must be positive")
    for prices in (opens, highs, lows):
        if prices is not None and any(price <= 0 for price in prices):
            raise ValueError("OHLC prices must be positive")
    if highs is not None and lows is not None and any(
        highs[index] < lows[index] for index in range(len(closes))
    ):
        raise ValueError("high prices cannot be below low prices")
    for index in range(len(closes)):
        candle_open = opens[index] if opens is not None else closes[index]
        if highs is not None and highs[index] < max(candle_open, closes[index]):
            raise ValueError("high prices must include the candle open and close")
        if lows is not None and lows[index] > min(candle_open, closes[index]):
            raise ValueError("low prices must include the candle open and close")
    if any(timestamps[index] <= timestamps[index - 1] for index in range(1, len(timestamps))):
        raise ValueError("timestamps must be strictly increasing")

    signals = generate_ma_signals(closes, definition.fast_period, definition.slow_period)
    if not allow_short:
        signals = [
            StrategySide.FLAT if signal == StrategySide.SHORT else signal
            for signal in signals
        ]
    trades: list[BacktestTrade] = []
    equity = initial_capital
    position_side: StrategySide = StrategySide.FLAT
    entry_price = Decimal(0)
    quantity = Decimal(0)
    entry_fee = Decimal(0)
    entry_time = 0
    stop_price = Decimal(0)
    take_price = Decimal(0)
    peak_equity = equity
    max_drawdown = Decimal(0)
    equity_curve: list[dict] = [{"time": timestamps[0], "equity": str(equity)}]

    slippage = slippage_bps / Decimal("10000")

    def execution_price(raw_price: Decimal, side: StrategySide, entering: bool) -> Decimal:
        is_buy = (side == StrategySide.LONG and entering) or (
            side == StrategySide.SHORT and not entering
        )
        return raw_price * (Decimal("1") + slippage if is_buy else Decimal("1") - slippage)

    def close_position(
        index: int,
        raw_price: Decimal,
        reason: Literal["signal", "stop_loss", "take_profit", "end"],
    ) -> None:
        nonlocal equity, position_side, quantity, entry_fee
        exit_price = execution_price(raw_price, position_side, entering=False)
        side_sign = Decimal("1") if position_side == StrategySide.LONG else Decimal("-1")
        gross_pnl = quantity * side_sign * (exit_price - entry_price)
        exit_fee = quantity * exit_price * commission_rate
        held_seconds = max(0, timestamps[index] - entry_time)
        funding_cost = (
            quantity
            * entry_price
            * funding_rate_bps_per_8h
            / Decimal("10000")
            * Decimal(held_seconds)
            / Decimal(28_800)
            if apply_funding
            else Decimal("0")
        )
        net_pnl = gross_pnl - entry_fee - exit_fee - funding_cost
        entry_notional = quantity * entry_price
        risk_amount = entry_notional * definition.stop_loss_percent / Decimal("100")
        equity += gross_pnl - exit_fee - funding_cost
        trades.append(
            BacktestTrade(
                entry_time=entry_time,
                exit_time=timestamps[index],
                side=position_side,
                entry_price=entry_price,
                exit_price=exit_price,
                return_percent=net_pnl / entry_notional * Decimal("100"),
                exit_reason=reason,
                gross_pnl=gross_pnl,
                net_pnl=net_pnl,
                fees=entry_fee + exit_fee,
                funding_cost=funding_cost,
                r_multiple=net_pnl / risk_amount,
            )
        )
        position_side = StrategySide.FLAT
        quantity = Decimal("0")
        entry_fee = Decimal("0")

    for index in range(1, len(closes)):
        open_price = opens[index] if opens is not None else closes[index]
        high_price = highs[index] if highs is not None else closes[index]
        low_price = lows[index] if lows is not None else closes[index]
        timestamp = timestamps[index]
        previous_signal = signals[index - 1]
        closed_by_barrier = False

        if position_side != StrategySide.FLAT:
            exit_reason: Literal["signal", "stop_loss", "take_profit", "end"] | None = None
            exit_price = open_price
            if position_side == StrategySide.LONG and open_price <= stop_price:
                exit_reason = "stop_loss"
                exit_price = open_price
            elif position_side == StrategySide.SHORT and open_price >= stop_price:
                exit_reason = "stop_loss"
                exit_price = open_price
            elif position_side == StrategySide.LONG and low_price <= stop_price:
                exit_reason = "stop_loss"
                exit_price = stop_price
            elif position_side == StrategySide.SHORT and high_price >= stop_price:
                exit_reason = "stop_loss"
                exit_price = stop_price
            elif position_side == StrategySide.LONG and open_price >= take_price:
                exit_reason = "take_profit"
                exit_price = open_price
            elif position_side == StrategySide.SHORT and open_price <= take_price:
                exit_reason = "take_profit"
                exit_price = open_price
            elif position_side == StrategySide.LONG and high_price >= take_price:
                exit_reason = "take_profit"
                exit_price = take_price
            elif position_side == StrategySide.SHORT and low_price <= take_price:
                exit_reason = "take_profit"
                exit_price = take_price
            elif previous_signal != position_side:
                exit_reason = "signal"

            if exit_reason is not None:
                close_position(index, exit_price, exit_reason)
                closed_by_barrier = exit_reason in {"stop_loss", "take_profit"}

        if (
            position_side == StrategySide.FLAT
            and previous_signal != StrategySide.FLAT
            and not closed_by_barrier
        ):
            position_side = previous_signal
            raw_entry = open_price
            entry_price = execution_price(raw_entry, position_side, entering=True)
            entry_time = timestamp
            side_notional = min(
                equity,
                equity * risk_percent / (definition.stop_loss_percent / Decimal("100")),
            )
            quantity = side_notional / entry_price
            entry_fee = quantity * entry_price * commission_rate
            equity -= entry_fee
            side_sign = Decimal("1") if position_side == StrategySide.LONG else Decimal("-1")
            stop_price = entry_price * (
                Decimal("1")
                - side_sign * definition.stop_loss_percent / Decimal("100")
            )
            take_price = entry_price * (
                Decimal("1")
                + side_sign * definition.take_profit_percent / Decimal("100")
            )
            if position_side == StrategySide.LONG and low_price <= stop_price:
                close_position(index, stop_price, "stop_loss")
                closed_by_barrier = True
            elif position_side == StrategySide.SHORT and high_price >= stop_price:
                close_position(index, stop_price, "stop_loss")
                closed_by_barrier = True
            elif position_side == StrategySide.LONG and high_price >= take_price:
                close_position(index, take_price, "take_profit")
                closed_by_barrier = True
            elif position_side == StrategySide.SHORT and low_price <= take_price:
                close_position(index, take_price, "take_profit")
                closed_by_barrier = True

        marked_equity = equity
        if position_side != StrategySide.FLAT:
            side_sign = Decimal("1") if position_side == StrategySide.LONG else Decimal("-1")
            marked_equity += quantity * side_sign * (closes[index] - entry_price)
        peak_equity = max(peak_equity, marked_equity)
        drawdown = (peak_equity - marked_equity) / peak_equity * Decimal("100")
        max_drawdown = max(max_drawdown, drawdown)
        equity_curve.append({"time": timestamp, "equity": str(marked_equity)})

    if position_side != StrategySide.FLAT:
        close_position(len(closes) - 1, closes[-1], "end")
        equity_curve[-1]["equity"] = str(equity)
        peak_equity = max(peak_equity, equity)
        final_drawdown = (peak_equity - equity) / peak_equity * Decimal("100")
        max_drawdown = max(max_drawdown, final_drawdown)

    winning = [trade for trade in trades if trade.net_pnl > 0]
    gross_profit = sum((trade.gross_pnl for trade in trades if trade.gross_pnl > 0), Decimal("0"))
    gross_loss = abs(
        sum((trade.gross_pnl for trade in trades if trade.gross_pnl < 0), Decimal("0"))
    )
    net_profit = equity - initial_capital
    returns = [trade.return_percent / Decimal("100") for trade in trades]
    average_return = sum(returns, Decimal("0")) / Decimal(len(returns)) if returns else Decimal("0")
    variance = (
        sum(((item - average_return) ** 2 for item in returns), Decimal("0"))
        / Decimal(len(returns))
        if returns
        else Decimal("0")
    )
    deviation = variance.sqrt() if variance > 0 else Decimal("0")
    downside = (
        sum((min(item, Decimal("0")) ** 2 for item in returns), Decimal("0"))
        / Decimal(len(returns))
        if returns
        else Decimal("0")
    )
    downside_deviation = downside.sqrt() if downside > 0 else Decimal("0")

    def side_metrics(side: StrategySide) -> dict:
        side_trades = [trade for trade in trades if trade.side == side]
        side_wins = sum(trade.net_pnl > 0 for trade in side_trades)
        side_profit = sum((trade.net_pnl for trade in side_trades), Decimal("0"))
        return {
            "trade_count": len(side_trades),
            "net_profit": str(side_profit),
            "win_rate_percent": str(
                Decimal(side_wins) / Decimal(len(side_trades)) * Decimal("100")
                if side_trades
                else Decimal("0")
            ),
        }

    total_return = (equity / initial_capital - Decimal("1")) * Decimal("100")
    return {
        "strategy": definition.name,
        "initial_capital": str(initial_capital),
        "ending_capital": str(equity),
        "net_profit": str(net_profit),
        "gross_profit": str(gross_profit),
        "gross_loss": str(gross_loss),
        "total_return_percent": str(total_return),
        "max_drawdown_percent": str(max_drawdown),
        "trade_count": len(trades),
        "win_count": len(winning),
        "win_rate_percent": str(
            Decimal(len(winning)) / Decimal(len(trades)) * Decimal("100")
            if trades else Decimal("0")
        ),
        "profit_factor": str(gross_profit / gross_loss) if gross_loss else None,
        "expectancy": str(net_profit / Decimal(len(trades))) if trades else "0",
        "average_r": str(
            sum((trade.r_multiple for trade in trades), Decimal("0")) / Decimal(len(trades))
            if trades else Decimal("0")
        ),
        "average_holding_seconds": str(
            sum((trade.exit_time - trade.entry_time for trade in trades), 0) / len(trades)
            if trades else 0
        ),
        "sharpe_ratio": str(average_return / deviation * Decimal(len(returns)).sqrt())
        if deviation
        else None,
        "sortino_ratio": str(average_return / downside_deviation * Decimal(len(returns)).sqrt())
        if downside_deviation
        else None,
        "long_performance": side_metrics(StrategySide.LONG),
        "short_performance": side_metrics(StrategySide.SHORT),
        "trades": [
            {
                "entry_time": trade.entry_time,
                "exit_time": trade.exit_time,
                "side": trade.side.value,
                "entry_price": str(trade.entry_price),
                "exit_price": str(trade.exit_price),
                "return_percent": str(trade.return_percent),
                "exit_reason": trade.exit_reason,
                "gross_pnl": str(trade.gross_pnl),
                "net_pnl": str(trade.net_pnl),
                "fees": str(trade.fees),
                "funding_cost": str(trade.funding_cost),
                "r_multiple": str(trade.r_multiple),
                "holding_seconds": trade.exit_time - trade.entry_time,
            }
            for trade in trades
        ],
        "equity_curve": equity_curve,
    }
