import { FormEvent, useCallback, useEffect, useState } from "react";
import { getApiUrl } from "./api";

type RiskStatus = {
  execution_mode: "paper";
  paper_trading_enabled: boolean;
  live_trading_enabled: boolean;
  kill_switch_enabled: boolean;
  limits: {
    max_order_notional: string;
    max_daily_loss: string;
    max_open_positions: number;
    fee_rate: string;
    futures_initial_margin_rate: string;
  };
  open_positions: number;
  daily_net_realized_pnl: string;
  daily_loss_limit_reached: boolean;
};

type Account = { balance: string; currency: string; execution_mode: "paper" };
type Position = {
  market: string;
  symbol: string;
  quantity: string;
  entry_price: string;
  realized_pnl: string;
};
type Order = {
  id: string;
  market: string;
  symbol: string;
  side: string;
  quantity: string;
  fill_price: string;
  fee: string;
  status: string;
};

async function request<T>(
  path: string,
  token: string,
  method = "GET",
  body?: object,
): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.detail || `Request failed (${response.status})`);
  }
  return payload as T;
}

export function PaperTradingWorkspace() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState("");
  const [market, setMarket] = useState<"spot" | "futures">("spot");
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [side, setSide] = useState<"BUY" | "SELL">("BUY");
  const [quantity, setQuantity] = useState("0.001");
  const [account, setAccount] = useState<Account | null>(null);
  const [risk, setRisk] = useState<RiskStatus | null>(null);
  const [positions, setPositions] = useState<Position[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async (accessToken: string) => {
    const [nextAccount, nextRisk, nextPositions, nextOrders] = await Promise.all([
      request<Account>(getApiUrl("/api/v1/trading/paper/account"), accessToken),
      request<RiskStatus>(getApiUrl("/api/v1/trading/risk"), accessToken),
      request<{ positions: Position[] }>(getApiUrl("/api/v1/trading/paper/positions"), accessToken),
      request<{ orders: Order[] }>(getApiUrl("/api/v1/trading/paper/orders?limit=20"), accessToken),
    ]);
    setAccount(nextAccount);
    setRisk(nextRisk);
    setPositions(nextPositions.positions);
    setOrders(nextOrders.orders);
  }, []);

  useEffect(() => {
    if (!token) return;
    void refresh(token).catch((error: unknown) => {
      setMessage(error instanceof Error ? error.message : "Unable to load paper account");
    });
  }, [token, refresh]);

  async function login(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(getApiUrl("/api/v1/auth/login"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.detail || "Login failed");
      setToken(payload.access_token as string);
      setPassword("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Login failed");
    } finally {
      setBusy(false);
    }
  }

  async function register() {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(getApiUrl("/api/v1/auth/register"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.detail || "Registration failed");
      setMessage("Account created. Log in to open your paper account.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Registration failed");
    } finally {
      setBusy(false);
    }
  }

  async function submitOrder(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const result = await request<Order>(
        getApiUrl("/api/v1/trading/paper/orders"),
        token,
        "POST",
        { market, symbol, side, quantity },
      );
      setMessage(`Paper order filled at ${result.fill_price} USDT.`);
      await refresh(token);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Paper order failed");
    } finally {
      setBusy(false);
    }
  }

  async function toggleKillSwitch() {
    if (!risk) return;
    setBusy(true);
    setMessage("");
    try {
      await request(
        getApiUrl("/api/v1/trading/risk/kill-switch"),
        token,
        "POST",
        { enabled: !risk.kill_switch_enabled },
      );
      await refresh(token);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Kill switch update failed");
    } finally {
      setBusy(false);
    }
  }

  async function reconcile() {
    setBusy(true);
    setMessage("");
    try {
      const result = await request<{ positions: number }>(
        getApiUrl("/api/v1/trading/paper/reconcile"),
        token,
        "POST",
        {},
      );
      setMessage(`Reconciled ${result.positions} paper positions from executed orders.`);
      await refresh(token);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Reconciliation failed");
    } finally {
      setBusy(false);
    }
  }

  if (!token) {
    return (
      <section className="paper-workspace">
        <header className="automation-header">
          <div>
            <p className="eyebrow">SIMULATED EXECUTION ONLY</p>
            <h1>Paper Trading</h1>
          </div>
          <span className="execution-mode">LIVE TRADING DISABLED</span>
        </header>
        <form className="paper-login" onSubmit={(event) => void login(event)}>
          <label>Email<input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
          <label>Password<input type="password" required minLength={12} value={password} onChange={(event) => setPassword(event.target.value)} /></label>
          <div className="paper-actions">
            <button type="submit" disabled={busy}>Login</button>
            <button type="button" disabled={busy} onClick={() => void register()}>Create account</button>
          </div>
          <p>Paper account access requires login. Password must be at least 12 characters to register.</p>
          {message && <p role="status">{message}</p>}
        </form>
      </section>
    );
  }

  return (
    <section className="paper-workspace">
      <header className="automation-header">
        <div>
          <p className="eyebrow">SIMULATED EXECUTION ONLY · PUBLIC BINANCE PRICES</p>
          <h1>Paper Trading</h1>
        </div>
        <button type="button" className="safety-button" onClick={() => setToken("")}>Log out</button>
      </header>
      <div className="paper-summary">
        <article><span>Paper balance</span><strong>{account?.balance ?? "—"} {account?.currency ?? ""}</strong></article>
        <article><span>Daily realized PnL</span><strong>{risk?.daily_net_realized_pnl ?? "—"} USDT</strong></article>
        <article><span>Open positions</span><strong>{risk?.open_positions ?? "—"} / {risk?.limits.max_open_positions ?? "—"}</strong></article>
        <article><span>Max order notional</span><strong>{risk?.limits.max_order_notional ?? "—"} USDT</strong></article>
      </div>
      <div className="paper-controls">
        <form className="paper-order-form" onSubmit={(event) => void submitOrder(event)}>
          <h2>Market order simulation</h2>
          <label>Market
            <select value={market} onChange={(event) => setMarket(event.target.value as "spot" | "futures")}>
              <option value="spot">Spot</option>
              <option value="futures">USD-M Futures</option>
            </select>
          </label>
          <label>Symbol<input value={symbol} onChange={(event) => setSymbol(event.target.value.toUpperCase())} /></label>
          <label>Side
            <select value={side} onChange={(event) => setSide(event.target.value as "BUY" | "SELL")}>
              <option value="BUY">Buy</option>
              <option value="SELL">Sell</option>
            </select>
          </label>
          <label>Quantity<input type="number" min="0" step="any" required value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label>
          <button type="submit" disabled={busy || !risk?.paper_trading_enabled || risk.kill_switch_enabled || risk.daily_loss_limit_reached}>
            Simulate market order
          </button>
          <p>Filled against the latest Binance public ticker price. Exchange lot/min-notional and account risk limits are applied.</p>
        </form>
        <aside className="paper-risk">
          <h2>Risk controls</h2>
          <p>Daily loss limit: {risk?.limits.max_daily_loss ?? "—"} USDT</p>
          <p>Paper fee: {risk?.limits.fee_rate ?? "—"}</p>
          <p>Futures initial margin: {risk?.limits.futures_initial_margin_rate ?? "—"}</p>
          <p>{risk?.daily_loss_limit_reached ? "Daily loss limit reached" : "Daily loss limit clear"}</p>
          <button type="button" disabled={busy} onClick={() => void toggleKillSwitch()}>
            {risk?.kill_switch_enabled ? "Disable paper kill switch" : "Enable paper kill switch"}
          </button>
          <button type="button" disabled={busy} onClick={() => void reconcile()}>Reconcile positions</button>
        </aside>
      </div>
      {message && <p className="paper-message" role="status">{message}</p>}
      <div className="paper-tables">
        <section>
          <h2>Open positions</h2>
          {positions.length ? (
            <div className="paper-table">
              <div className="paper-row paper-heading"><span>Market / Symbol</span><span>Quantity</span><span>Entry</span><span>Realized PnL</span></div>
              {positions.map((position) => (
                <div className="paper-row" key={`${position.market}:${position.symbol}`}>
                  <span>{position.market.toUpperCase()} · {position.symbol}</span>
                  <span>{position.quantity}</span><span>{position.entry_price}</span><span>{position.realized_pnl}</span>
                </div>
              ))}
            </div>
          ) : <p>No open positions.</p>}
        </section>
        <section>
          <h2>Recent paper fills</h2>
          {orders.length ? (
            <div className="paper-table">
              <div className="paper-row paper-heading"><span>Market / Symbol</span><span>Side / Qty</span><span>Fill price</span><span>Fee</span></div>
              {orders.map((order) => (
                <div className="paper-row" key={order.id}>
                  <span>{order.market.toUpperCase()} · {order.symbol}</span>
                  <span>{order.side} {order.quantity}</span><span>{order.fill_price}</span><span>{order.fee}</span>
                </div>
              ))}
            </div>
          ) : <p>No fills yet.</p>}
        </section>
      </div>
    </section>
  );
}
