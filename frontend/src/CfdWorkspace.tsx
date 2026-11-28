import { type FormEvent, useEffect, useState } from "react";
import { getApiUrl } from "./api";

type BrokerConnection = {
  id: string;
  broker_id: "vantage" | "exness";
  name: string;
  terminal_id: string;
  server: string;
  account_masked: string;
  status: string;
  last_success_at: string | null;
  metadata: Record<string, unknown> | null;
};

async function requestJson<T>(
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
  const payload = await response.json().catch(() => ({})) as T & { detail?: string };
  if (!response.ok) {
    throw new Error(payload.detail || `Request failed (${response.status})`);
  }
  return payload;
}

export function CfdWorkspace() {
  const [token, setToken] = useState(() => localStorage.getItem("axen-access-token") ?? "");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [connections, setConnections] = useState<BrokerConnection[]>([]);
  const [message, setMessage] = useState("");
  const [brokerId, setBrokerId] = useState<"vantage" | "exness">("vantage");
  const [name, setName] = useState("Vantage MT5");
  const [terminalId, setTerminalId] = useState("");
  const [server, setServer] = useState("");
  const [accountMasked, setAccountMasked] = useState("");
  const [symbol, setSymbol] = useState("XAUUSD");

  async function refresh(activeToken: string) {
    const result = await requestJson<{ connections: BrokerConnection[] }>(
      getApiUrl("/api/v1/mt5/connections"),
      activeToken,
    );
    setConnections(result.connections);
  }

  useEffect(() => {
    if (!token) return;
    void refresh(token).catch((error: unknown) => {
      setMessage(error instanceof Error ? error.message : "Unable to load broker connections");
    });
  }, [token]);

  async function login(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    try {
      const response = await fetch(getApiUrl("/api/v1/auth/login"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const payload = await response.json() as { access_token?: string; detail?: string };
      if (!response.ok || !payload.access_token) {
        throw new Error(payload.detail || "Login failed");
      }
      localStorage.setItem("axen-access-token", payload.access_token);
      setToken(payload.access_token);
      setPassword("");
      setMessage("Authenticated.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Login failed");
    }
  }

  async function addConnection(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    setMessage("");
    try {
      await requestJson(
        getApiUrl("/api/v1/mt5/connections"),
        token,
        "POST",
        {
          broker_id: brokerId,
          name,
          terminal_id: terminalId,
          server,
          account_masked: accountMasked,
        },
      );
      await refresh(token);
      setTerminalId("");
      setAccountMasked("");
      setMessage("Connection registered. Live status requires a Windows MT5 connector.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to add connection");
    }
  }

  async function disconnect(connection: BrokerConnection) {
    if (!token) return;
    try {
      await requestJson(
        getApiUrl(`/api/v1/mt5/connections/${connection.id}/disconnect`),
        token,
        "POST",
      );
      await refresh(token);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Disconnect failed");
    }
  }

  if (!token) {
    return (
      <section className="cfd-workspace">
        <header className="automation-header">
          <div><p className="eyebrow">MT5 DATA MODULE</p><h1>CFD Broker Connections</h1></div>
        </header>
        <form className="cfd-auth" onSubmit={login}>
          <label>Email<input value={email} onChange={(event) => setEmail(event.target.value)} type="email" required /></label>
          <label>Password<input value={password} onChange={(event) => setPassword(event.target.value)} type="password" required /></label>
          <button type="submit">Authenticate</button>
          {message && <small>{message}</small>}
        </form>
      </section>
    );
  }

  return (
    <section className="cfd-workspace">
      <header className="automation-header">
        <div>
          <p className="eyebrow">MT5 DATA MODULE · READ ONLY</p>
          <h1>CFD Broker Connections</h1>
        </div>
        <button type="button" className="safety-button" onClick={() => {
          setToken("");
          localStorage.removeItem("axen-access-token");
        }}>Log out</button>
      </header>

      <div className="cfd-layout">
        <aside className="cfd-panel cfd-register">
          <h2>Add broker terminal</h2>
          <form onSubmit={addConnection}>
            <label>Broker
              <select value={brokerId} onChange={(event) => {
                const broker = event.target.value as "vantage" | "exness";
                setBrokerId(broker);
                setName(broker === "vantage" ? "Vantage MT5" : "Exness MT5");
              }}>
                <option value="vantage">Vantage MT5</option>
                <option value="exness">Exness MT5</option>
              </select>
            </label>
            <label>Connection name<input value={name} onChange={(event) => setName(event.target.value)} required /></label>
            <label>Terminal ID<input value={terminalId} onChange={(event) => setTerminalId(event.target.value)} required placeholder="Local connector terminal reference" /></label>
            <label>Server<input value={server} onChange={(event) => setServer(event.target.value)} placeholder="Broker server name" /></label>
            <label>Masked account<input value={accountMasked} onChange={(event) => setAccountMasked(event.target.value)} placeholder="******1234" /></label>
            <button type="submit">Register terminal</button>
          </form>
        </aside>

        <section className="cfd-panel cfd-connections">
          <h2>Connections</h2>
          {connections.map((connection) => (
            <article className="cfd-connection" key={connection.id}>
              <div>
                <strong>{connection.name}</strong>
                <span>{connection.broker_id.toUpperCase()}</span>
              </div>
              <dl>
                <div><dt>Status</dt><dd className={`cfd-status ${connection.status}`}>{connection.status}</dd></div>
                <div><dt>Server</dt><dd>{connection.server || "Not reported"}</dd></div>
                <div><dt>Account</dt><dd>{connection.account_masked || "Masked"}</dd></div>
                <div><dt>Last data</dt><dd>{connection.last_success_at ? new Date(connection.last_success_at).toLocaleString() : "No verified feed"}</dd></div>
              </dl>
              <button type="button" onClick={() => void disconnect(connection)}>Disconnect</button>
            </article>
          ))}
          {!connections.length && <p className="cfd-empty">No MT5 terminal registered.</p>}
        </section>

        <section className="cfd-panel cfd-watch">
          <h2>CFD Market Watch</h2>
          <label>Instrument<input value={symbol} onChange={(event) => setSymbol(event.target.value.toUpperCase())} /></label>
          <div className="cfd-limitations">
            <strong>Data caution</strong>
            <p>Broker tick volume is activity, not exchange-traded volume. Bid/ask and market depth remain broker-specific observations.</p>
            {!connections.length
              ? "No live broker feed is connected."
              : "A live chart will only show bars received from the selected registered terminal."}
          </div>
        </section>
      </div>
      {message && <div className="cfd-message" role="status">{message}</div>}
    </section>
  );
}
