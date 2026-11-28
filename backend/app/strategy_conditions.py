from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Any


SUPPORTED_METRICS = {
    "current_price",
    "price_change_percent",
    "spread_bps",
    "aggressive_buy_volume",
    "aggressive_sell_volume",
    "delta",
    "delta_percent",
    "cvd",
    "order_book_imbalance",
    "vwap",
    "poc_price",
    "liquidity_wall_count",
}
COMPARISON_OPERATORS = {"gt", "lt", "eq", "cross_above", "cross_below"}


@dataclass(frozen=True)
class ConditionEvaluation:
    matched: bool
    missing_metrics: tuple[str, ...]
    evidence: tuple[dict[str, Any], ...]


def validate_expression(expression: object, depth: int = 0, budget: list[int] | None = None) -> None:
    if depth > 8:
        raise ValueError("Condition nesting exceeds the maximum depth")
    if budget is None:
        budget = [0]
    budget[0] += 1
    if budget[0] > 50:
        raise ValueError("A strategy can contain at most 50 condition nodes")
    if not isinstance(expression, dict) or len(expression) != 1:
        raise ValueError("Each condition must contain exactly one logical or metric operator")

    operator, operand = next(iter(expression.items()))
    if operator in {"all", "any"}:
        if not isinstance(operand, list) or not operand:
            raise ValueError(f"{operator} requires a non-empty list")
        for child in operand:
            validate_expression(child, depth + 1, budget)
        return
    if operator == "not":
        validate_expression(operand, depth + 1, budget)
        return
    if operator != "condition":
        raise ValueError("Expected 'all', 'any', 'not', or 'condition'")
    if not isinstance(operand, dict) or set(operand) != {"metric", "operator", "value"}:
        raise ValueError("A condition requires metric, operator, and value")
    metric = operand["metric"]
    comparison = operand["operator"]
    if not isinstance(metric, str) or metric not in SUPPORTED_METRICS:
        raise ValueError(f"Unsupported or unavailable metric: {operand['metric']}")
    if not isinstance(comparison, str) or comparison not in COMPARISON_OPERATORS:
        raise ValueError(f"Unsupported comparison operator: {operand['operator']}")
    try:
        value = Decimal(str(operand["value"]))
    except (InvalidOperation, TypeError, ValueError) as exc:
        raise ValueError("Condition value must be a finite decimal") from exc
    if not value.is_finite():
        raise ValueError("Condition value must be a finite decimal")


def evaluate_expression(
    expression: dict,
    current: dict[str, Decimal],
    previous: dict[str, Decimal] | None = None,
) -> ConditionEvaluation:
    validate_expression(expression)
    previous = previous or {}

    def evaluate(node: dict) -> ConditionEvaluation:
        operator, operand = next(iter(node.items()))
        if operator in {"all", "any"}:
            children = [evaluate(child) for child in operand]
            matched = (
                all(child.matched for child in children)
                if operator == "all"
                else any(child.matched for child in children)
            )
            return ConditionEvaluation(
                matched,
                tuple(sorted({metric for child in children for metric in child.missing_metrics})),
                tuple(evidence for child in children for evidence in child.evidence),
            )
        if operator == "not":
            child = evaluate(operand)
            return ConditionEvaluation(
                not child.matched if not child.missing_metrics else False,
                child.missing_metrics,
                child.evidence,
            )

        metric = operand["metric"]
        if metric not in current:
            return ConditionEvaluation(False, (metric,), ({
                "metric": metric,
                "operator": operand["operator"],
                "expected": str(operand["value"]),
                "available": False,
                "matched": False,
            },))
        actual = current[metric]
        expected = Decimal(str(operand["value"]))
        comparison = operand["operator"]
        if comparison in {"cross_above", "cross_below"} and metric not in previous:
            return ConditionEvaluation(
                False,
                (metric,),
                ({
                    "metric": metric,
                    "operator": comparison,
                    "actual": str(actual),
                    "expected": str(expected),
                    "previous": None,
                    "available": False,
                    "matched": False,
                },),
            )
        if comparison == "gt":
            matched = actual > expected
        elif comparison == "lt":
            matched = actual < expected
        elif comparison == "eq":
            matched = actual == expected
        elif comparison == "cross_above":
            matched = metric in previous and previous[metric] <= expected < actual
        else:
            matched = metric in previous and previous[metric] >= expected > actual
        return ConditionEvaluation(
            matched,
            (),
            ({
                "metric": metric,
                "operator": comparison,
                "actual": str(actual),
                "expected": str(expected),
                "previous": str(previous[metric]) if metric in previous else None,
                "available": True,
                "matched": matched,
            },),
        )

    return evaluate(expression)


def extract_live_metrics(ticker: dict, order_flow: dict) -> dict[str, Decimal]:
    metrics: dict[str, Decimal] = {
        "current_price": Decimal(str(ticker["last_price"])),
        "price_change_percent": Decimal(str(ticker["price_change_percent"])),
    }
    bid = Decimal(str(ticker.get("bid", "0")))
    ask = Decimal(str(ticker.get("ask", "0")))
    midpoint = (bid + ask) / Decimal("2")
    if bid > 0 and ask >= bid and midpoint > 0:
        metrics["spread_bps"] = (ask - bid) / midpoint * Decimal("10000")

    analytics = order_flow.get("analytics", {})
    book = order_flow.get("book", {})
    if book.get("synced") is True and book.get("imbalance") is not None:
        metrics["order_book_imbalance"] = Decimal(str(book["imbalance"]))
    if analytics.get("cvd") is not None:
        metrics["cvd"] = Decimal(str(analytics["cvd"]))
    if analytics.get("vwap") is not None and Decimal(str(analytics["vwap"])) > 0:
        metrics["vwap"] = Decimal(str(analytics["vwap"]))

    footprint = analytics.get("footprint", [])
    if footprint:
        latest = footprint[-1]
        buy = Decimal(str(latest.get("buy", "0")))
        sell = Decimal(str(latest.get("sell", "0")))
        delta = buy - sell
        volume = buy + sell
        metrics["aggressive_buy_volume"] = buy
        metrics["aggressive_sell_volume"] = sell
        metrics["delta"] = delta
        if volume > 0:
            metrics["delta_percent"] = delta / volume * Decimal("100")

    poc = analytics.get("poc")
    if poc and poc.get("price") is not None:
        metrics["poc_price"] = Decimal(str(poc["price"]))
    walls = order_flow.get("liquidity", {}).get("walls")
    if walls is not None:
        metrics["liquidity_wall_count"] = Decimal(len(walls))
    return metrics
