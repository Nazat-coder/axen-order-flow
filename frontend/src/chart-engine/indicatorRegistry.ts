export type IndicatorId = "SMA" | "EMA" | "WMA" | "VWMA" | "RMA" | "HMA" | "VWAP";

export type IndicatorDefinition = {
  id: IndicatorId;
  label: string;
  overlay: boolean;
  defaultPeriod: number;
};

export const indicatorRegistry: readonly IndicatorDefinition[] = [
  { id: "SMA", label: "Simple Moving Average", overlay: true, defaultPeriod: 20 },
  { id: "EMA", label: "Exponential Moving Average", overlay: true, defaultPeriod: 20 },
  { id: "WMA", label: "Weighted Moving Average", overlay: true, defaultPeriod: 20 },
  { id: "VWMA", label: "Volume Weighted Moving Average", overlay: true, defaultPeriod: 20 },
  { id: "RMA", label: "Running Moving Average", overlay: true, defaultPeriod: 14 },
  { id: "HMA", label: "Hull Moving Average", overlay: true, defaultPeriod: 20 },
  { id: "VWAP", label: "UTC Session VWAP", overlay: true, defaultPeriod: 0 },
];

export function getIndicatorDefinition(id: IndicatorId): IndicatorDefinition | null {
  return indicatorRegistry.find((definition) => definition.id === id) ?? null;
}
