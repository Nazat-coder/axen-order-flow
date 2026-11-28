from dataclasses import dataclass
from decimal import Decimal


@dataclass(frozen=True)
class MarketFeatures:
    price_change_percent: Decimal
    delta_ratio: Decimal | None
    imbalance: Decimal | None


def analyze_market(features: MarketFeatures) -> dict:
    momentum = max(Decimal("-1"), min(Decimal("1"), features.price_change_percent / Decimal("5")))
    weighted: list[tuple[str, Decimal, Decimal]] = [
        ("24h momentum", momentum, Decimal("0.35"))
    ]
    if features.delta_ratio is not None:
        flow = max(Decimal("-1"), min(Decimal("1"), features.delta_ratio))
        weighted.append(("order-flow delta ratio", flow, Decimal("0.45")))
    if features.imbalance is not None:
        liquidity = max(Decimal("-1"), min(Decimal("1"), features.imbalance))
        weighted.append(("order-book imbalance", liquidity, Decimal("0.20")))
    total_weight = sum((weight for _, _, weight in weighted), Decimal("0"))
    score = sum(
        (value * weight for _, value, weight in weighted),
        Decimal("0"),
    ) / total_weight
    score = max(Decimal("-1"), min(Decimal("1"), score))

    if score >= Decimal("0.25"):
        bias = "bullish"
    elif score <= Decimal("-0.25"):
        bias = "bearish"
    else:
        bias = "neutral"

    contributors = [
        {
            "feature": label,
            "contribution": str(value * weight / total_weight),
            "weight": str(weight / total_weight),
        }
        for label, value, weight in weighted
    ]
    return {
        "model": "transparent-rule-baseline-v1",
        "model_version": "rule-baseline-v1",
        "prediction": bias,
        "bias": bias,
        "score": str(score),
        "confidence": str((abs(score) * Decimal("100")).quantize(Decimal("0.01"))),
        "probability": None,
        "contributors": contributors,
        "disclaimer": (
            "Explainable rule baseline only. Confidence is a bounded score, not a calibrated "
            "probability or trained-model prediction."
        ),
    }
