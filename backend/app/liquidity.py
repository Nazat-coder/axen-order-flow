from collections import deque
from decimal import Decimal
from typing import Iterable


def decimal(value: object) -> Decimal:
    return Decimal(str(value))


class LiquidityHeatmap:
    def __init__(self, limit: int = 80) -> None:
        self.limit = limit
        self.history: deque[dict] = deque(maxlen=limit)

    def add_snapshot(self, timestamp_ms: int, bids: Iterable[list], asks: Iterable[list]) -> None:
        bid_map = {decimal(price): decimal(quantity) for price, quantity in bids}
        ask_map = {decimal(price): decimal(quantity) for price, quantity in asks}
        self.history.append({
            "timestamp_ms": timestamp_ms,
            "bids": [[format(price, "f"), format(quantity, "f")] for price, quantity in bid_map.items()],
            "asks": [[format(price, "f"), format(quantity, "f")] for price, quantity in ask_map.items()],
        })

    def snapshot(self) -> dict:
        walls: list[dict] = []
        if not self.history:
            return {"history": [], "walls": [], "synced": False}

        latest = self.history[-1]
        for side, levels in (("bid", latest["bids"]), ("ask", latest["asks"])):
            if not levels:
                continue
            price, quantity = max(levels, key=lambda level: decimal(level[1]))
            price_value = decimal(price)
            quantity_value = decimal(quantity)
            walls.append({
                "side": side,
                "price": format(price_value, "f"),
                "quantity": format(quantity_value, "f"),
            })

        return {
            "history": list(self.history),
            "walls": walls,
            "synced": True,
        }
