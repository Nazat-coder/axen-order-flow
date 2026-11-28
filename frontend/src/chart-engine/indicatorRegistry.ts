export type IndicatorId =
  | "SMA"
  | "EMA"
  | "WMA"
  | "VWMA"
  | "RMA"
  | "HMA"
  | "VWAP"
  | "RSI"
  | "SUPERTREND"
  | "BB"
  | "ORB";

export type IndicatorCategory = "trend" | "momentum" | "volatility" | "session";
export type IndicatorRepaintBehavior = "updates-current-bar" | "confirmed-bar" | "session-range";

export type IndicatorDefinition = {
  id: IndicatorId;
  label: string;
  category: IndicatorCategory;
  version: string;
  description: string;
  overlay: boolean;
  defaultPeriod: number;
  dataRequirements: readonly ("OHLC" | "volume")[];
  supportedDataSources: readonly ("binance" | "vantage" | "exness")[];
  repaintBehavior: IndicatorRepaintBehavior;
};

export const indicatorRegistry: readonly IndicatorDefinition[] = [
  { id: "SMA", label: "Simple Moving Average", category: "trend", version: "1.0.0", description: "Arithmetic mean of closing prices.", overlay: true, defaultPeriod: 20, dataRequirements: ["OHLC"], supportedDataSources: ["binance", "vantage", "exness"], repaintBehavior: "updates-current-bar" },
  { id: "EMA", label: "Exponential Moving Average", category: "trend", version: "1.0.0", description: "Exponentially weighted closing-price average.", overlay: true, defaultPeriod: 20, dataRequirements: ["OHLC"], supportedDataSources: ["binance", "vantage", "exness"], repaintBehavior: "updates-current-bar" },
  { id: "WMA", label: "Weighted Moving Average", category: "trend", version: "1.0.0", description: "Linearly weighted closing-price average.", overlay: true, defaultPeriod: 20, dataRequirements: ["OHLC"], supportedDataSources: ["binance", "vantage", "exness"], repaintBehavior: "updates-current-bar" },
  { id: "VWMA", label: "Volume Weighted Moving Average", category: "trend", version: "1.0.0", description: "Closing-price average weighted by the source candle's reported volume.", overlay: true, defaultPeriod: 20, dataRequirements: ["OHLC", "volume"], supportedDataSources: ["binance", "vantage", "exness"], repaintBehavior: "updates-current-bar" },
  { id: "RMA", label: "Running Moving Average", category: "trend", version: "1.0.0", description: "Wilder smoothed closing-price average.", overlay: true, defaultPeriod: 14, dataRequirements: ["OHLC"], supportedDataSources: ["binance", "vantage", "exness"], repaintBehavior: "updates-current-bar" },
  { id: "HMA", label: "Hull Moving Average", category: "trend", version: "1.0.0", description: "Hull weighted moving average derived from WMA.", overlay: true, defaultPeriod: 20, dataRequirements: ["OHLC"], supportedDataSources: ["binance", "vantage", "exness"], repaintBehavior: "updates-current-bar" },
  { id: "VWAP", label: "UTC Session VWAP", category: "trend", version: "1.0.0", description: "UTC-session typical price weighted by reported candle volume.", overlay: true, defaultPeriod: 0, dataRequirements: ["OHLC", "volume"], supportedDataSources: ["binance", "vantage", "exness"], repaintBehavior: "updates-current-bar" },
  { id: "RSI", label: "Relative Strength Index", category: "momentum", version: "1.0.0", description: "Wilder RSI calculated from candle closes.", overlay: false, defaultPeriod: 14, dataRequirements: ["OHLC"], supportedDataSources: ["binance", "vantage", "exness"], repaintBehavior: "updates-current-bar" },
  { id: "SUPERTREND", label: "Supertrend", category: "trend", version: "1.0.0", description: "ATR-based trailing trend bands using candle OHLC.", overlay: true, defaultPeriod: 10, dataRequirements: ["OHLC"], supportedDataSources: ["binance", "vantage", "exness"], repaintBehavior: "updates-current-bar" },
  { id: "BB", label: "Bollinger Bands", category: "volatility", version: "1.0.0", description: "SMA envelope using population standard deviation.", overlay: true, defaultPeriod: 20, dataRequirements: ["OHLC"], supportedDataSources: ["binance", "vantage", "exness"], repaintBehavior: "updates-current-bar" },
  { id: "ORB", label: "Opening Range Breakout", category: "session", version: "1.0.0", description: "UTC-day opening range, confirmed only after the configured range window closes.", overlay: true, defaultPeriod: 15, dataRequirements: ["OHLC"], supportedDataSources: ["binance", "vantage", "exness"], repaintBehavior: "session-range" },
];

export function getIndicatorDefinition(id: IndicatorId): IndicatorDefinition | null {
  return indicatorRegistry.find((definition) => definition.id === id) ?? null;
}
