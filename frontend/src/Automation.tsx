import { FormEvent, useCallback, useEffect, useState } from "react";
import { getApiUrl } from "./api";

type Metric =
  | "current_price"
  | "price_change_percent"
  | "spread_bps"
  | "aggressive_buy_volume"
  | "aggressive_sell_volume"
  | "delta"
  | "delta_percent"
  | "cvd"
  | "order_book_imbalance"
  | "vwap"
  | "poc_price"
  | "liquidity_wall_count";
type Comparison = "gt" | "lt" | "eq" | "cross_above" | "cross_below";
type Condition = { metric: Metric; operator: Comparison; value: string };
type Backtest = {
  strategy: string;
  symbol: string;
  market: string;
  interval: string;
  ending_capital: string;
  net_profit: string;
  total_return_percent: string;
  max_drawdown_percent: string;
  trade_count: number;
  win_rate_percent: string;
  profit_factor: string | null;
  average_r: string;
  sharpe_ratio: string | null;
  sortino_ratio: string | null;
  data_availability: Record<string, boolean | string>;
  trades: Array<{
    entry_time: number;
    exit_time: number;
    side: string;
    entry_price: string;
    exit_price: string;
    return_percent: string;
    exit_reason: string;
    fees: string;
    funding_cost: string;
  }>;
  equity_curve: Array<{ time: number; equity: string }>;
};
type AIResult = {
  model: string;
  prediction: string;
  score: string;
  confidence: string;
  probability: number | null;
  timestamp_utc: string;
  data_quality: { status: string; order_book_synced: boolean; trade_count: number; source: string };
  contributors: Array<{ feature: string; contribution: string; weight: string }>;
  disclaimer: string;
};
type Strategy = {
  id: number;
  name: string;
  status: "enabled" | "disabled";
  version: number;
  definition: {
    symbol: string;
    market: "spot" | "futures";
    timeframe: string;
    direction: "long" | "short";
    entry_conditions: unknown;
    confirmation_conditions: unknown;
    invalidation_conditions: unknown;
    stop_loss_percent: string;
    take_profit_percent: string;
  };
};
type Signal = {
  signal_id: string;
  symbol: string;
  market_type: string;
  direction: string;
  strategy_id: number;
  timestamp: string;
  entry_reference: string;
  stop_loss_reference: string;
  take_profit_reference: string;
  signal_quality_score: string;
  data_quality_status: string;
  status: string;
};
type StrategyTemplate = {
  id: string;
  name: string;
  description: string;
  direction: "long" | "short";
  entry_conditions: unknown;
};

const metricOptions: Array<{ value: Metric; label: string }> = [
  { value: "price_change_percent", label: "24h price change %" },
  { value: "order_book_imbalance", label: "Live order-book imbalance" },
  { value: "delta_percent", label: "Latest footprint delta %" },
  { value: "cvd", label: "Cumulative volume delta" },
  { value: "aggressive_buy_volume", label: "Aggressive buy volume" },
  { value: "aggressive_sell_volume", label: "Aggressive sell volume" },
  { value: "spread_bps", label: "Bid/ask spread (bps)" },
  { value: "current_price", label: "Current price" },
  { value: "vwap", label: "Session VWAP" },
  { value: "poc_price", label: "Current POC price" },
  { value: "liquidity_wall_count", label: "Detected liquidity walls" },
];
const comparisonOptions: Array<{ value: Comparison; label: string }> = [
  { value: "gt", label: "Greater than" },
  { value: "lt", label: "Less than" },
  { value: "eq", label: "Equal to" },
  { value: "cross_above", label: "Cross above" },
  { value: "cross_below", label: "Cross below" },
];

async function requestJson<T>(
  url: string,
  method = "GET",
  body?: Record<string, unknown>,
  token?: string,
): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const payload: unknown = response.status === 204 ? null : await response.json();
  if (!response.ok) {
    const detail =
      typeof payload === "object" && payload !== null && "detail" in payload
        ? payload.detail
        : null;
    throw new Error(typeof detail === "string" ? detail : `Request failed (${response.status})`);
  }
  return payload as T;
}

function conditionFromExpression(expression: unknown): Condition[] {
  if (typeof expression !== "object" || expression === null) return [];
  const node = expression as Record<string, unknown>;
  if ("condition" in node && typeof node.condition === "object" && node.condition !== null) {
    const condition = node.condition as Record<string, unknown>;
    if (
      typeof condition.metric === "string" &&
      typeof condition.operator === "string" &&
      typeof condition.value === "string" &&
      metricOptions.some((option) => option.value === condition.metric) &&
      comparisonOptions.some((option) => option.value === condition.operator)
    ) {
      return [{
        metric: condition.metric as Metric,
        operator: condition.operator as Comparison,
        value: condition.value,
      }];
    }
    return [];
  }
  const children = Array.isArray(node.all) ? node.all : Array.isArray(node.any) ? node.any : [];
  return children.flatMap(conditionFromExpression);
}

function expressionFor(
  first: Condition,
  second: Condition | null,
  logic: "all" | "any",
): Record<string, unknown> {
  const conditions = [first, ...(second ? [second] : [])].map((condition) => ({
    condition,
  }));
  return conditions.length === 1 ? conditions[0] : { [logic]: conditions };
}

export function AutomationWorkspace() {
  const [name, setName] = useState("BTC Order-flow Strategy");
  const [market, setMarket] = useState<"spot" | "futures">("spot");
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [interval, setInterval] = useState("1m");
  const [direction, setDirection] = useState<"long" | "short">("long");
  const [fast, setFast] = useState(9);
  const [slow, setSlow] = useState(21);
  const [stopLoss, setStopLoss] = useState(2);
  const [takeProfit, setTakeProfit] = useState(4);
  const [entryMetric, setEntryMetric] = useState<Metric>("price_change_percent");
  const [entryOperator, setEntryOperator] = useState<Comparison>("gt");
  const [entryThreshold, setEntryThreshold] = useState("0.5");
  const [secondMetric, setSecondMetric] = useState<Metric | "">("");
  const [secondOperator, setSecondOperator] = useState<Comparison>("gt");
  const [secondThreshold, setSecondThreshold] = useState("0.15");
  const [logic, setLogic] = useState<"all" | "any">("all");
  const [confirmationMetric, setConfirmationMetric] = useState<Metric | "">("");
  const [confirmationThreshold, setConfirmationThreshold] = useState("0");
  const [invalidationMetric, setInvalidationMetric] = useState<Metric | "">("");
  const [invalidationThreshold, setInvalidationThreshold] = useState("0");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [commission, setCommission] = useState(0.04);
  const [slippage, setSlippage] = useState(2);
  const [fundingRate, setFundingRate] = useState(0);
  const [riskPercent, setRiskPercent] = useState(1);
  const [backtest, setBacktest] = useState<Backtest | null>(null);
  const [ai, setAI] = useState<AIResult | null>(null);
  const [strategies, setStrategies] = useState<Strategy[]>([]);
  const [signals, setSignals] = useState<Signal[]>([]);
  const [templates, setTemplates] = useState<StrategyTemplate[]>([]);
  const [selectedStrategy, setSelectedStrategy] = useState<number | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const refreshWorkspace = useCallback(async (accessToken: string) => {
    const [strategyResponse, signalResponse] = await Promise.all([
      requestJson<{ strategies: Strategy[] }>(getApiUrl("/api/v1/automation/strategies"), "GET", undefined, accessToken),
      requestJson<{ signals: Signal[] }>(getApiUrl("/api/v1/automation/signals?limit=30"), "GET", undefined, accessToken),
    ]);
    setStrategies(strategyResponse.strategies);
    setSignals(signalResponse.signals);
  }, []);

  useEffect(() => {
    void requestJson<{ templates: StrategyTemplate[] }>(getApiUrl("/api/v1/automation/strategies/templates"))
      .then((response) => setTemplates(response.templates))
      .catch((error: unknown) => {
        setMessage(error instanceof Error ? error.message : "Unable to load strategy templates");
      });
  }, []);

  useEffect(() => {
    if (!token) return;
    let active = true;
    const refresh = async () => {
      try {
        const [strategyResponse, signalResponse] = await Promise.all([
          requestJson<{ strategies: Strategy[] }>(getApiUrl("/api/v1/automation/strategies"), "GET", undefined, token),
          requestJson<{ signals: Signal[] }>(getApiUrl("/api/v1/automation/signals?limit=30"), "GET", undefined, token),
        ]);
        if (active) {
          setStrategies(strategyResponse.strategies);
          setSignals(signalResponse.signals);
        }
      } catch (error) {
        if (active) setMessage(error instanceof Error ? error.message : "Unable to refresh automation data");
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 10_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [token]);

  async function authenticate(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const response = await requestJson<{ access_token: string }>(
        getApiUrl("/api/v1/auth/login"),
        "POST",
        { email, password },
      );
      setToken(response.access_token);
      setPassword("");
      setMessage("Authenticated. Strategy actions remain signal-only.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Authentication failed");
    } finally {
      setBusy(false);
    }
  }

  async function registerAccount() {
    setBusy(true);
    setMessage("");
    try {
      await requestJson(getApiUrl("/api/v1/auth/register"), "POST", { email, password });
      setMessage("Account created. Log in to manage strategies and signals.");
      setPassword("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Registration failed");
    } finally {
      setBusy(false);
    }
  }

  async function runBacktest() {
    setBusy(true);
    setMessage("");
    try {
      const request: Record<string, unknown> = {
        name,
        symbol,
        market,
        interval,
        fast_period: fast,
        slow_period: slow,
        stop_loss_percent: stopLoss,
        take_profit_percent: takeProfit,
        initial_capital: 10_000,
        limit: 500,
        commission_rate: commission / 100,
        slippage_bps: slippage,
        risk_percent: riskPercent,
        funding_rate_bps_per_8h: fundingRate,
      };
      if (startDate) request.start_time = new Date(startDate).getTime();
      if (endDate) request.end_time = new Date(endDate).getTime();
      setBacktest(await requestJson<Backtest>(getApiUrl("/api/v1/automation/backtest"), "POST", request));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Backtest failed");
    } finally {
      setBusy(false);
    }
  }

  async function runAI() {
    setBusy(true);
    setMessage("");
    try {
      setAI(await requestJson<AIResult>(getApiUrl("/api/v1/automation/ai/analyze"), "POST", { market, symbol }));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Live market analysis failed");
    } finally {
      setBusy(false);
    }
  }

  async function saveStrategy(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    setBusy(true);
    setMessage("");
    const entry = expressionFor(
      { metric: entryMetric, operator: entryOperator, value: entryThreshold },
      secondMetric
        ? { metric: secondMetric, operator: secondOperator, value: secondThreshold }
        : null,
      logic,
    );
    const confirmation = confirmationMetric
      ? { condition: { metric: confirmationMetric, operator: "gt", value: confirmationThreshold } }
      : null;
    const invalidation = invalidationMetric
      ? { condition: { metric: invalidationMetric, operator: "lt", value: invalidationThreshold } }
      : null;
    const body = {
      name,
      symbol,
      market,
      interval,
      direction,
      entry_conditions: entry,
      confirmation_conditions: confirmation,
      invalidation_conditions: invalidation,
      stop_loss_percent: stopLoss,
      take_profit_percent: takeProfit,
    };
    try {
      const saved = await requestJson<Strategy>(
        selectedStrategy
          ? getApiUrl(`/api/v1/automation/strategies/${selectedStrategy}`)
          : getApiUrl("/api/v1/automation/strategies"),
        selectedStrategy ? "PUT" : "POST",
        body,
        token,
      );
      setSelectedStrategy(saved.id);
      setMessage(`Saved version ${saved.version}. Enable to monitor live public market events.`);
      await refreshWorkspace(token);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Strategy save failed");
    } finally {
      setBusy(false);
    }
  }

  function editStrategy(strategy: Strategy) {
    setSelectedStrategy(strategy.id);
    setName(strategy.name);
    setSymbol(strategy.definition.symbol);
    setMarket(strategy.definition.market);
    setInterval(strategy.definition.timeframe);
    setDirection(strategy.definition.direction);
    setStopLoss(Number(strategy.definition.stop_loss_percent));
    setTakeProfit(Number(strategy.definition.take_profit_percent));
    const entries = conditionFromExpression(strategy.definition.entry_conditions);
    if (entries[0]) {
      setEntryMetric(entries[0].metric);
      setEntryOperator(entries[0].operator);
      setEntryThreshold(entries[0].value);
    }
    if (entries[1]) {
      setSecondMetric(entries[1].metric);
      setSecondOperator(entries[1].operator);
      setSecondThreshold(entries[1].value);
      setLogic(
        typeof strategy.definition.entry_conditions === "object" &&
          strategy.definition.entry_conditions !== null &&
          "any" in strategy.definition.entry_conditions
          ? "any"
          : "all",
      );
    } else {
      setSecondMetric("");
    }
    const confirmations = conditionFromExpression(strategy.definition.confirmation_conditions);
    setConfirmationMetric(confirmations[0]?.metric ?? "");
    setConfirmationThreshold(confirmations[0]?.value ?? "0");
    const invalidations = conditionFromExpression(strategy.definition.invalidation_conditions);
    setInvalidationMetric(invalidations[0]?.metric ?? "");
    setInvalidationThreshold(invalidations[0]?.value ?? "0");
  }

  function applyTemplate(template: StrategyTemplate) {
    setName(template.name);
    setDirection(template.direction);
    const conditions = conditionFromExpression(template.entry_conditions);
    if (conditions[0]) {
      setEntryMetric(conditions[0].metric);
      setEntryOperator(conditions[0].operator);
      setEntryThreshold(conditions[0].value);
    }
    if (conditions[1]) {
      setSecondMetric(conditions[1].metric);
      setSecondOperator(conditions[1].operator);
      setSecondThreshold(conditions[1].value);
      setLogic("all");
    } else {
      setSecondMetric("");
    }
    setMessage(`Template applied: ${template.description}`);
  }

  async function strategyAction(strategy: Strategy, action: "enable" | "disable" | "duplicate" | "delete") {
    if (!token) return;
    setBusy(true);
    setMessage("");
    try {
      if (action === "delete") {
        await requestJson<void>(getApiUrl(`/api/v1/automation/strategies/${strategy.id}`), "DELETE", undefined, token);
      } else if (action === "duplicate") {
        await requestJson(
          getApiUrl(`/api/v1/automation/strategies/${strategy.id}/duplicate`),
          "POST",
          { name: `${strategy.name} copy` },
          token,
        );
      } else {
        await requestJson(
          getApiUrl(`/api/v1/automation/strategies/${strategy.id}/${action}`),
          "POST",
          undefined,
          token,
        );
      }
      if (selectedStrategy === strategy.id && action === "delete") setSelectedStrategy(null);
      await refreshWorkspace(token);
      setMessage(`Strategy ${action} completed.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : `Strategy ${action} failed`);
    } finally {
      setBusy(false);
    }
  }

  if (!token) {
    return (
      <section className="automation-workspace">
        <header className="automation-header">
          <div>
            <p className="eyebrow">AUTOMATION AND AI</p>
            <h1>Strategy Lab</h1>
          </div>
          <span className="execution-mode">SIGNAL-ONLY · LIVE ORDERS DISABLED</span>
        </header>
        <form className="paper-login" onSubmit={(event) => void authenticate(event)}>
          <label>Email<input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
          <label>Password<input type="password" required minLength={12} value={password} onChange={(event) => setPassword(event.target.value)} /></label>
          <div className="paper-actions">
            <button type="submit" disabled={busy}>Log in</button>
            <button type="button" disabled={busy} onClick={() => void registerAccount()}>Create account</button>
          </div>
          {message && <p role="status">{message}</p>}
        </form>
      </section>
    );
  }

  return (
    <section className="automation-workspace">
      <header className="automation-header">
        <div>
          <p className="eyebrow">AUTOMATION AND AI</p>
          <h1>Strategy Lab</h1>
        </div>
        <button type="button" className="safety-button" onClick={() => setToken("")}>
          Signal-only · Log out
        </button>
      </header>

      <div className="automation-grid">
        <article className="automation-panel">
          <h2>Strategy Builder</h2>
          <div className="paper-actions">
          {templates.map((template) => (
            <button type="button" key={template.id} disabled={busy} onClick={() => applyTemplate(template)}>
              Use {template.name}
            </button>
          ))}
          </div>
          <form onSubmit={(event) => void saveStrategy(event)}>
            <label>Name<input value={name} onChange={(event) => setName(event.target.value)} required /></label>
            <div className="form-row">
              <label>Market
                <select value={market} onChange={(event) => setMarket(event.target.value as "spot" | "futures")}>
                  <option value="spot">Spot</option><option value="futures">USD-M Futures</option>
                </select>
              </label>
              <label>Symbol<input value={symbol} onChange={(event) => setSymbol(event.target.value.toUpperCase())} required /></label>
              <label>Direction
                <select value={direction} onChange={(event) => setDirection(event.target.value as "long" | "short")}>
                  <option value="long">Long</option><option value="short">Short</option>
                </select>
              </label>
            </div>
            <div className="form-row">
              <label>Timeframe
                <select value={interval} onChange={(event) => setInterval(event.target.value)}>
                  <option>1m</option><option>5m</option><option>15m</option><option>1h</option><option>4h</option><option>1d</option>
                </select>
              </label>
              <label>Stop loss %<input type="number" min="0.1" max="100" step="0.1" value={stopLoss} onChange={(event) => setStopLoss(Number(event.target.value))} /></label>
              <label>Take profit %<input type="number" min="0.1" max="100" step="0.1" value={takeProfit} onChange={(event) => setTakeProfit(Number(event.target.value))} /></label>
            </div>
            <h3>Entry rules</h3>
            <div className="form-row">
              <label>Metric
                <select value={entryMetric} onChange={(event) => setEntryMetric(event.target.value as Metric)}>
                  {metricOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
                </select>
              </label>
              <label>Operator
                <select value={entryOperator} onChange={(event) => setEntryOperator(event.target.value as Comparison)}>
                  {comparisonOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
                </select>
              </label>
              <label>Value<input value={entryThreshold} onChange={(event) => setEntryThreshold(event.target.value)} inputMode="decimal" /></label>
            </div>
            <div className="form-row">
              <label>Second metric (optional)
                <select value={secondMetric} onChange={(event) => setSecondMetric(event.target.value as Metric | "")}>
                  <option value="">None</option>
                  {metricOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
                </select>
              </label>
              {secondMetric && <>
                <label>Combine
                  <select value={logic} onChange={(event) => setLogic(event.target.value as "all" | "any")}>
                    <option value="all">AND</option><option value="any">OR</option>
                  </select>
                </label>
                <label>Operator
                  <select value={secondOperator} onChange={(event) => setSecondOperator(event.target.value as Comparison)}>
                    {comparisonOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
                  </select>
                </label>
                <label>Value<input value={secondThreshold} onChange={(event) => setSecondThreshold(event.target.value)} inputMode="decimal" /></label>
              </>}
            </div>
            <div className="form-row">
              <label>Confirmation metric (optional)
                <select value={confirmationMetric} onChange={(event) => setConfirmationMetric(event.target.value as Metric | "")}>
                  <option value="">No confirmation</option>
                  {metricOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
                </select>
              </label>
              {confirmationMetric && <label>Greater than<input value={confirmationThreshold} onChange={(event) => setConfirmationThreshold(event.target.value)} inputMode="decimal" /></label>}
              <label>Invalidation metric (optional)
                <select value={invalidationMetric} onChange={(event) => setInvalidationMetric(event.target.value as Metric | "")}>
                  <option value="">None</option>
                  {metricOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
                </select>
              </label>
              {invalidationMetric && <label>Less than<input value={invalidationThreshold} onChange={(event) => setInvalidationThreshold(event.target.value)} inputMode="decimal" /></label>}
            </div>
            <p className="disclaimer">
              Rules use live Binance ticker/order-flow values only. Historical depth-dependent signals are not backtested.
            </p>
            <button type="submit" disabled={busy}>{selectedStrategy ? "Save new version" : "Create strategy"}</button>
            {selectedStrategy && <button type="button" disabled={busy} onClick={() => setSelectedStrategy(null)}>New strategy</button>}
          </form>
        </article>

        <article className="automation-panel">
          <h2>AI Market Intelligence</h2>
          {ai ? (
            <>
              <div className={`ai-bias ${ai.prediction}`}>{ai.prediction}</div>
              <div className="ai-score">Rule score {Number(ai.score).toFixed(3)}</div>
              <div className="ai-confidence">Heuristic confidence {Number(ai.confidence).toFixed(1)}%</div>
              <p>Data quality: {ai.data_quality.status} · Book synced: {String(ai.data_quality.order_book_synced)}</p>
              <p>{ai.data_quality.source} · {new Date(ai.timestamp_utc).toLocaleTimeString()}</p>
              {ai.contributors.map((item) => (
                <div className="contributor" key={item.feature}>
                  <span>{item.feature}</span><b>{Number(item.contribution).toFixed(3)}</b>
                </div>
              ))}
              <p className="disclaimer">{ai.disclaimer}</p>
            </>
          ) : <p className="empty-copy">Analyze current public Binance price and available order-flow data.</p>}
          <button type="button" onClick={() => void runAI()} disabled={busy}>Analyze live market</button>
          <p className="disclaimer">This explainable baseline is not a trained or calibrated predictive model.</p>
        </article>

        <article className="automation-panel">
          <h2>Backtesting Lab · SMA crossover</h2>
          <div className="form-row">
            <label>Fast SMA<input type="number" min="2" max="500" value={fast} onChange={(event) => setFast(Number(event.target.value))} /></label>
            <label>Slow SMA<input type="number" min="3" max="1000" value={slow} onChange={(event) => setSlow(Number(event.target.value))} /></label>
          </div>
          <div className="form-row">
            <label>Start date<input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} /></label>
            <label>End date<input type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} /></label>
          </div>
          <div className="form-row">
            <label>Commission %<input type="number" min="0" max="10" step="0.01" value={commission} onChange={(event) => setCommission(Number(event.target.value))} /></label>
            <label>Slippage bps<input type="number" min="0" max="1000" value={slippage} onChange={(event) => setSlippage(Number(event.target.value))} /></label>
            {market === "futures" && <label>Funding bps / 8h<input type="number" min="-1000" max="1000" value={fundingRate} onChange={(event) => setFundingRate(Number(event.target.value))} /></label>}
            <label>Risk %<input type="number" min="0.1" max="100" step="0.1" value={riskPercent} onChange={(event) => setRiskPercent(Number(event.target.value))} /></label>
          </div>
          <button type="button" onClick={() => void runBacktest()} disabled={busy}>Run closed-candle backtest</button>
          {backtest && (
            <>
              <div className="backtest-metrics">
                <div><span>Net PnL</span><strong className={Number(backtest.net_profit) >= 0 ? "positive" : "negative"}>{Number(backtest.net_profit).toFixed(2)}</strong></div>
                <div><span>Win Rate</span><strong>{Number(backtest.win_rate_percent).toFixed(1)}%</strong></div>
                <div><span>Profit Factor</span><strong>{backtest.profit_factor ?? "—"}</strong></div>
                <div><span>Max Drawdown</span><strong>{Number(backtest.max_drawdown_percent).toFixed(2)}%</strong></div>
                <div><span>Average R</span><strong>{Number(backtest.average_r).toFixed(2)}</strong></div>
                <div><span>Trades</span><strong>{backtest.trade_count}</strong></div>
              </div>
              <p className="disclaimer">
                Closed candles only. Historical order book, footprint, and executed-trade data are unavailable; strategy results do not simulate those features.
              </p>
              <div className="trade-table">
                <div className="trade-row trade-head"><span>Side</span><span>Entry</span><span>Exit</span><span>Return</span><span>Fees</span><span>Exit</span></div>
                {backtest.trades.slice(-10).map((trade, index) => (
                  <div className="trade-row" key={`${trade.entry_time}-${index}`}>
                    <span>{trade.side}</span>
                    <span>{Number(trade.entry_price).toLocaleString(undefined, { maximumFractionDigits: 4 })}</span>
                    <span>{Number(trade.exit_price).toLocaleString(undefined, { maximumFractionDigits: 4 })}</span>
                    <span className={Number(trade.return_percent) >= 0 ? "positive" : "negative"}>{Number(trade.return_percent).toFixed(2)}%</span>
                    <span>{Number(trade.fees).toFixed(3)}</span>
                    <span>{trade.exit_reason}</span>
                  </div>
                ))}
              </div>
              <p>Sharpe: {backtest.sharpe_ratio ?? "N/A"} · Sortino: {backtest.sortino_ratio ?? "N/A"}</p>
            </>
          )}
        </article>
      </div>

      <div className="automation-grid">
        <article className="automation-panel backtest-panel">
          <h2>Strategy Library · {strategies.length}</h2>
          {strategies.length ? strategies.map((strategy) => (
            <div className="contributor" key={strategy.id}>
              <span>
                <b>{strategy.name}</b> · {strategy.definition.market.toUpperCase()} {strategy.definition.symbol}
                <small> v{strategy.version} · {strategy.status}</small>
              </span>
              <div className="paper-actions">
                <button type="button" disabled={busy} onClick={() => editStrategy(strategy)}>Edit</button>
                <button type="button" disabled={busy} onClick={() => void strategyAction(strategy, "duplicate")}>Duplicate</button>
                <button type="button" disabled={busy} onClick={() => void strategyAction(strategy, strategy.status === "enabled" ? "disable" : "enable")}>
                  {strategy.status === "enabled" ? "Disable" : "Enable"}
                </button>
                <button type="button" disabled={busy} onClick={() => void strategyAction(strategy, "delete")}>Delete</button>
              </div>
            </div>
          )) : <p className="empty-copy">No saved strategies yet.</p>}
        </article>
        <article className="automation-panel backtest-panel">
          <h2>Signal Monitor · {signals.length}</h2>
          {signals.length ? signals.map((signal) => (
            <div className="contributor" key={signal.signal_id}>
              <span>
                <b>{signal.direction.toUpperCase()} · {signal.market_type.toUpperCase()} {signal.symbol}</b>
                <small> {new Date(signal.timestamp).toLocaleString()} · {signal.status} · data {signal.data_quality_status}</small>
              </span>
              <span>Entry {Number(signal.entry_reference).toLocaleString()} · SL {Number(signal.stop_loss_reference).toLocaleString()} · TP {Number(signal.take_profit_reference).toLocaleString()}</span>
            </div>
          )) : <p className="empty-copy">No generated signals. Enable a strategy with conditions supported by currently available live data.</p>}
        </article>
      </div>
      {message && <p className="automation-error" role="status">{message}</p>}
    </section>
  );
}
