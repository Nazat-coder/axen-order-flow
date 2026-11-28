export type FootprintSourceBar = {
  timestamp_ms: number;
  buy: string;
  sell: string;
  levels: Array<{ price: string; buy: string; sell: string }>;
};

export type FootprintBar = {
  time: number;
  buy: number;
  sell: number;
  delta: number;
  levels: Array<{ price: number; buy: number; sell: number }>;
};

export type FootprintDisplayMode = "bid-ask" | "delta" | "volume" | "pro";
export type FootprintImbalanceMode = "diagonal" | "horizontal" | "both";
export type FootprintRowInput = { row: number; buy: number; sell: number };
export type FootprintRowAnalysis = FootprintRowInput & {
  poc: boolean;
  imbalance: "buy" | "sell" | null;
  stacked: boolean;
};
export type FootprintBarSignals = {
  absorption: "buy" | "sell" | null;
  buyersExhausted: boolean;
  sellersExhausted: boolean;
  unfinishedHigh: boolean;
  unfinishedLow: boolean;
};

export function calculateDeltaPercentage(bar: Pick<FootprintBar, "buy" | "sell" | "delta">): number {
  const volume = bar.buy + bar.sell;
  return volume === 0 ? 0 : (bar.delta / volume) * 100;
}

export function analyzeFootprintBarSignals(
  bar: FootprintBar,
  candle: { open: number; close: number },
  minVolume = 1,
  ratio = 3,
): FootprintBarSignals {
  const absorption =
    bar.buy >= minVolume &&
    bar.sell >= minVolume &&
    bar.buy / bar.sell >= ratio &&
    candle.close < candle.open
      ? "buy"
      : bar.buy >= minVolume &&
          bar.sell >= minVolume &&
          bar.sell / bar.buy >= ratio &&
          candle.close > candle.open
        ? "sell"
        : null;
  const levels = [...bar.levels].sort((left, right) => left.price - right.price);
  const low = levels[0];
  const nextLow = levels[1];
  const high = levels[levels.length - 1];
  const previousHigh = levels[levels.length - 2];
  return {
    absorption,
    buyersExhausted: Boolean(
      high &&
      previousHigh &&
      previousHigh.buy >= minVolume &&
      high.buy <= previousHigh.buy / ratio,
    ),
    sellersExhausted: Boolean(
      low &&
      nextLow &&
      nextLow.sell >= minVolume &&
      low.sell <= nextLow.sell / ratio,
    ),
    unfinishedHigh: Boolean(high && high.buy >= minVolume && high.sell >= minVolume),
    unfinishedLow: Boolean(low && low.buy >= minVolume && low.sell >= minVolume),
  };
}

export function analyzeFootprintRows(
  rows: FootprintRowInput[],
  ratio = 3,
  minVolume = 1,
  minStack = 3,
  mode: FootprintImbalanceMode = "diagonal",
): FootprintRowAnalysis[] {
  if (!rows.length) return [];
  const sorted = [...rows].sort((left, right) => left.row - right.row);
  const byRow = new Map(sorted.map((item) => [item.row, item]));
  const poc = sorted.reduce((best, item) =>
    item.buy + item.sell > best.buy + best.sell ? item : best,
  );
  const analyzed = sorted.map((item) => {
    const below = byRow.get(item.row - 1);
    const above = byRow.get(item.row + 1);
    const diagonalBuyRatio = item.buy / Math.max(below?.sell ?? 0, 0.000001);
    const diagonalSellRatio = item.sell / Math.max(above?.buy ?? 0, 0.000001);
    const horizontalBuyRatio = item.buy / Math.max(item.sell, 0.000001);
    const horizontalSellRatio = item.sell / Math.max(item.buy, 0.000001);
    const diagonalBuy =
      below !== undefined && item.buy >= minVolume && diagonalBuyRatio >= ratio;
    const diagonalSell =
      above !== undefined && item.sell >= minVolume && diagonalSellRatio >= ratio;
    const horizontalBuy =
      item.buy >= minVolume && horizontalBuyRatio >= ratio;
    const horizontalSell =
      item.sell >= minVolume && horizontalSellRatio >= ratio;
    const buySignal =
      mode === "diagonal"
        ? diagonalBuy
        : mode === "horizontal"
          ? horizontalBuy
          : diagonalBuy || horizontalBuy;
    const sellSignal =
      mode === "diagonal"
        ? diagonalSell
        : mode === "horizontal"
          ? horizontalSell
          : diagonalSell || horizontalSell;
    const buyStrength = Math.max(
      diagonalBuy ? diagonalBuyRatio : 0,
      horizontalBuy ? horizontalBuyRatio : 0,
    );
    const sellStrength = Math.max(
      diagonalSell ? diagonalSellRatio : 0,
      horizontalSell ? horizontalSellRatio : 0,
    );
    let imbalance: FootprintRowAnalysis["imbalance"] = null;
    if (buySignal && (!sellSignal || buyStrength >= sellStrength)) {
      imbalance = "buy";
    } else if (sellSignal) {
      imbalance = "sell";
    }
    return {
      ...item,
      poc: item.row === poc.row,
      imbalance,
      stacked: false,
    };
  });

  let stack: FootprintRowAnalysis[] = [];
  const markStack = () => {
    if (stack.length >= minStack) stack.forEach((item) => { item.stacked = true; });
    stack = [];
  };
  analyzed.forEach((item) => {
    const previous = stack[stack.length - 1];
    if (
      !item.imbalance ||
      (previous && (
        previous.imbalance !== item.imbalance ||
        item.row !== previous.row + 1
      ))
    ) {
      markStack();
    }
    if (item.imbalance) stack.push(item);
  });
  markStack();

  return analyzed;
}

function intervalSeconds(interval: string): number {
  const amount = Number.parseInt(interval, 10);
  const unit = interval.slice(-1);
  const unitSeconds = unit === "s" ? 1 : unit === "m" ? 60 : unit === "h" ? 3600 : 86400;
  return amount * unitSeconds;
}

export function aggregateFootprintBars(
  source: FootprintSourceBar[],
  interval: string,
): FootprintBar[] {
  const seconds = intervalSeconds(interval);
  const buckets = new Map<number, {
    buy: number;
    sell: number;
    levels: Map<number, { buy: number; sell: number }>;
  }>();

  source.forEach((bar) => {
    const time = Math.floor(bar.timestamp_ms / 1000 / seconds) * seconds;
    const bucket = buckets.get(time) ?? {
      buy: 0,
      sell: 0,
      levels: new Map<number, { buy: number; sell: number }>(),
    };
    bucket.buy += Number(bar.buy);
    bucket.sell += Number(bar.sell);
    bar.levels.forEach((level) => {
      const price = Number(level.price);
      const totals = bucket.levels.get(price) ?? { buy: 0, sell: 0 };
      totals.buy += Number(level.buy);
      totals.sell += Number(level.sell);
      bucket.levels.set(price, totals);
    });
    buckets.set(time, bucket);
  });

  return [...buckets.entries()]
    .sort(([left], [right]) => left - right)
    .map(([time, bucket]) => ({
      time,
      buy: bucket.buy,
      sell: bucket.sell,
      delta: bucket.buy - bucket.sell,
      levels: [...bucket.levels.entries()]
        .sort(([left], [right]) => left - right)
        .map(([price, totals]) => ({ price, ...totals })),
    }));
}
