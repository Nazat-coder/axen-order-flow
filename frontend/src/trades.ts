export type TradePrint = {
  id: number;
  timestamp: string;
  timestamp_ms?: number;
  price: string;
  quantity: string;
  buyer_aggressor: boolean;
  delta?: string;
};

export type TradeCandle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quote_volume: string;
  trade_count: number;
};

function tradeTimeMs(trade: TradePrint): number {
  return trade.timestamp_ms ?? Date.parse(trade.timestamp);
}

export function mergeTradeHistory(
  current: TradePrint[],
  incoming: TradePrint[],
  maximum = 50_000,
): TradePrint[] {
  const byId = new Map(current.map((trade) => [trade.id, trade]));
  incoming.forEach((trade) => byId.set(trade.id, trade));
  return [...byId.values()]
    .sort((left, right) =>
      tradeTimeMs(left) - tradeTimeMs(right) || left.id - right.id,
    )
    .slice(-maximum);
}

export function aggregateTradeCandles(
  trades: TradePrint[],
  intervalSeconds: number,
): TradeCandle[] {
  if (!Number.isInteger(intervalSeconds) || intervalSeconds <= 0) {
    throw new RangeError("Trade candle interval must be a positive whole number of seconds");
  }

  const sorted = [...trades].sort((left, right) =>
    tradeTimeMs(left) - tradeTimeMs(right) || left.id - right.id,
  );
  const buckets = new Map<number, TradeCandle>();

  sorted.forEach((trade) => {
    const timeMs = tradeTimeMs(trade);
    const price = Number(trade.price);
    const quantity = Number(trade.quantity);
    if (!Number.isFinite(timeMs) || !Number.isFinite(price) || !Number.isFinite(quantity)) {
      return;
    }

    const time = Math.floor(timeMs / 1000 / intervalSeconds) * intervalSeconds;
    const candle = buckets.get(time);
    if (candle) {
      candle.high = Math.max(candle.high, price);
      candle.low = Math.min(candle.low, price);
      candle.close = price;
      candle.volume += quantity;
      candle.quote_volume = String(Number(candle.quote_volume) + price * quantity);
      candle.trade_count += 1;
    } else {
      buckets.set(time, {
        time,
        open: price,
        high: price,
        low: price,
        close: price,
        volume: quantity,
        quote_volume: String(price * quantity),
        trade_count: 1,
      });
    }
  });

  return [...buckets.values()].sort((left, right) => left.time - right.time);
}

export function volumeBubbleRadius(notional: number, maximumNotional: number): number {
  if (!Number.isFinite(notional) || notional <= 0 || maximumNotional <= 0) return 0;
  return 3 + Math.sqrt(Math.min(notional / maximumNotional, 1)) * 10;
}
