from dataclasses import dataclass
from decimal import Decimal


@dataclass(frozen=True)
class SymbolFilters:
    min_quantity: Decimal
    max_quantity: Decimal
    quantity_step: Decimal
    min_notional: Decimal
    price_tick: Decimal

    @classmethod
    def from_exchange_info(cls, payload: dict) -> "SymbolFilters":
        try:
            symbol = payload["symbols"][0]
            filters = {item["filterType"]: item for item in symbol["filters"]}
            lot = filters.get("MARKET_LOT_SIZE") or filters["LOT_SIZE"]
            if Decimal(lot["stepSize"]) == 0:
                lot = filters["LOT_SIZE"]
            notional = filters.get("NOTIONAL", filters.get("MIN_NOTIONAL", {}))
            return cls(
                min_quantity=Decimal(lot["minQty"]),
                max_quantity=Decimal(lot["maxQty"]),
                quantity_step=Decimal(lot["stepSize"]),
                min_notional=Decimal(notional.get("minNotional", "0")),
                price_tick=Decimal(filters["PRICE_FILTER"]["tickSize"]),
            )
        except (IndexError, KeyError, TypeError, ValueError) as exc:
            raise ValueError("Invalid Binance exchange filters") from exc

    def validate_market_order(self, quantity: Decimal, price: Decimal) -> None:
        if quantity < self.min_quantity or quantity > self.max_quantity:
            raise ValueError("Quantity is outside the exchange limits")
        if self.quantity_step <= 0 or quantity % self.quantity_step != 0:
            raise ValueError("Quantity does not match the exchange lot size")
        if quantity * price < self.min_notional:
            raise ValueError("Order is below the exchange minimum notional")
