import { type FormEvent, useId, useState } from "react";
import { getApiUrl } from "./api";

const features = [
  ["chart-engine", "AXEN Custom Chart Engine", "A purpose-built canvas for multi-market analysis.", "Shape a focused workspace with native candlesticks, configurable intervals, drawing tools, and synchronized chart layouts."],
  ["footprint", "Advanced Footprint Charts", "Inspect executed volume at each price level.", "Compare buying and selling activity inside each candle to study participation and aggression, not just the closing price."],
  ["volume-profile", "Volume Profile", "See where activity gathered across a range.", "Plot traded volume by price and use points of control and value areas as context for your own analysis."],
  ["liquidity-heatmap", "Liquidity Heatmap", "Visualize resting liquidity as it changes.", "Follow displayed depth over time to identify areas where liquidity concentrates or moves. Displayed orders can change or disappear."],
  ["order-book", "Order Book Analytics", "Read depth and imbalance in context.", "Monitor bid and ask depth alongside synchronized market data, with tools designed to make book structure easier to interpret."],
  ["cvd", "Cumulative Volume Delta", "Track aggressive buying and selling over time.", "Explore cumulative delta and session-level trade flow as additional context—not as standalone trade signals."],
  ["smart-money", "Smart Money Concepts", "Map structure with a disciplined toolkit.", "Use market-structure annotations and liquidity concepts to frame price action. These are analytical overlays, not claims about participant identity."],
  ["indicators", "Technical Indicator Library", "Add technical context to your charts.", "Combine commonly used technical studies with custom chart layouts and order-flow views."],
  ["market-regime", "Market Regime Intelligence", "Put current conditions into a broader frame.", "Review volatility, trend, and multi-timeframe context to support a more structured read of changing market conditions."],
  ["ai-analytics", "AI Market Analytics", "Use AI to summarize analytical context.", "AI-assisted analysis can help organize market observations. Outputs may be incomplete or incorrect and are not financial advice or guaranteed signals."],
  ["strategy-builder", "Strategy Builder", "Turn a trading hypothesis into explicit rules.", "Configure and inspect strategy logic before evaluating it. Strategies require independent validation and risk controls."],
  ["backtesting", "Backtesting", "Study historical behavior before deployment.", "Evaluate rule-based ideas against available historical data, accounting for the limitations of historical simulations."],
  ["paper-trading", "Paper Trading", "Rehearse workflows without live orders.", "Practice order entry and review simulated positions in a non-live environment. Simulated results do not predict live outcomes."],
  ["risk-management", "Risk Management", "Make exposure and guardrails visible.", "Review configured limits and execution mode before placing orders. Risk controls do not eliminate the possibility of loss."],
] as const;

const candleData = [
  [42, 63, 55, 74], [70, 53, 65, 45], [61, 43, 48, 34], [46, 57, 52, 65],
  [51, 35, 40, 25], [39, 49, 45, 59], [47, 31, 37, 19], [40, 52, 48, 60],
  [49, 36, 42, 27], [43, 58, 51, 67], [53, 42, 48, 34], [48, 31, 37, 22],
  [39, 50, 44, 58], [45, 33, 39, 25], [41, 54, 48, 62], [49, 37, 43, 28],
  [45, 30, 36, 21], [38, 48, 43, 56], [44, 32, 38, 24], [40, 52, 46, 61],
];

function Brand() {
  return <a className="public-brand" href="/" aria-label="AXEN home"><span className="brand-mark">A</span><span>AXEN<small>ORDER FLOW PRO</small></span></a>;
}

function TerminalPreview() {
  const chartFillId = `chart-fill-${useId().replace(/:/g, "")}`;
  return (
    <div className="terminal-preview" aria-label="Illustrative interface preview, not live market data">
      <div className="preview-top">
        <div className="preview-brand"><span className="brand-mark">A</span><b>AXEN <i>ORDER FLOW PRO</i></b></div>
        <div className="preview-tabs"><span>CHART</span><span>FOOTPRINT</span><span>PROFILE</span></div>
        <span className="preview-mode"><i /> INTERFACE PREVIEW</span>
      </div>
      <div className="preview-workspace">
        <div className="preview-chart-panel">
          <div className="preview-chart-heading"><span><small>MARKET VIEW</small><b>Spot · USD-M Futures</b></span><span className="preview-period">1m　5m　15m　1h</span></div>
          <div className="chart-area">
            <div className="chart-grid" />
            <div className="chart-labels" aria-hidden="true"><span>ASK</span><span>PRICE</span><span>BID</span></div>
            <svg viewBox="0 0 640 180" role="img" aria-label="Illustrative candlestick chart, no live prices shown" preserveAspectRatio="none">
              <defs><linearGradient id={chartFillId} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#b6fa43" stopOpacity=".14" /><stop offset="1" stopColor="#b6fa43" stopOpacity="0" /></linearGradient></defs>
              <path d="M0 125 C55 118 65 96 108 104 S160 132 200 92 S260 102 300 78 S350 105 395 73 S440 80 480 53 S530 71 570 38 S615 52 640 28 L640 180 L0 180Z" fill={`url(#${chartFillId})`} />
              <path d="M0 125 C55 118 65 96 108 104 S160 132 200 92 S260 102 300 78 S350 105 395 73 S440 80 480 53 S530 71 570 38 S615 52 640 28" fill="none" stroke="#b6fa43" strokeWidth="1.5" opacity=".8" />
              {candleData.map(([open, high, close, low], index) => {
                const x = 20 + index * 30;
                const up = close < open;
                return <g key={index} opacity=".92"><path d={`M${x + 5} ${high}V${low}`} stroke={up ? "#b6fa43" : "#f08c76"} strokeWidth="1" /><rect x={x} y={Math.min(open, close)} width="10" height={Math.max(4, Math.abs(open - close))} fill={up ? "#b6fa43" : "#f08c76"} /></g>;
              })}
            </svg>
            <div className="volume-bars" aria-hidden="true">{Array.from({ length: 32 }, (_, i) => <i key={i} style={{ height: `${18 + ((i * 37 + 13) % 70)}%` }} />)}</div>
          </div>
          <div className="preview-chart-footer"><span>VOLUME</span><span>VWAP</span><span>DELTA</span><span>DRAWING TOOLS</span><span>MULTI-CHART</span></div>
        </div>
        <div className="preview-side">
          <div className="preview-widget">
            <h3>ORDER FLOW <span>FOOTPRINT</span></h3>
            <div className="footprint-head"><span>SELL</span><span>PRICE</span><span>BUY</span></div>
            {["LEVEL 01", "LEVEL 02", "LEVEL 03", "LEVEL 04", "LEVEL 05"].map((item, index) => <div className="footprint-row" key={item}><i style={{ width: `${32 + index * 9}%` }} /><span>{item}</span><i style={{ width: `${55 - index * 5}%` }} /></div>)}
          </div>
          <div className="preview-widget preview-profile"><h3>VOLUME PROFILE <span>RANGE</span></h3>{[76, 48, 91, 62, 43, 72].map((width, i) => <div className="profile-bar" key={i}><span>AREA {i + 1}</span><i style={{ width: `${width}%` }} /></div>)}</div>
        </div>
        <div className="preview-bottom">
          <div className="preview-widget"><h3>CUMULATIVE DELTA <span>CVD</span></h3><svg viewBox="0 0 260 40" aria-hidden="true"><path d="M0 28 L24 23 48 30 72 16 96 22 120 12 144 19 168 9 192 14 216 5 240 11 260 2" fill="none" stroke="#38d7d4" strokeWidth="1.7" /></svg></div>
          <div className="preview-widget"><h3>MARKET STRUCTURE <span>ANALYTICS</span></h3><div className="structure-bars"><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /></div></div>
          <div className="preview-widget"><h3>MARKET CONTEXT <span>OVERVIEW</span></h3><div className="context-tags"><span>REGIME</span><span>LIQUIDITY</span><span>TIMEFRAME</span></div></div>
        </div>
      </div>
      <p className="preview-disclaimer">Illustrative interface preview · No live market data or trading results shown</p>
    </div>
  );
}

function FeatureVisual({ index }: { index: number }) {
  const gradientId = `feature-gradient-${index}`;
  const accent = index % 2 ? "#50d9d3" : "#b6fa43";
  return (
    <div className={`feature-visual visual-${index % 4}`} aria-hidden="true">
      <div className="visual-top"><i /><i /><i /><span>AXEN / ANALYTICS</span></div>
      <div className="visual-graph">
        <svg viewBox="0 0 320 100" preserveAspectRatio="none">
          <defs><linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={accent} /><stop offset="1" stopColor={accent} stopOpacity="0" /></linearGradient></defs>
          <path d="M0 72 L28 60 51 68 78 39 100 48 127 32 149 49 177 25 201 37 230 20 258 32 285 12 320 24" fill="none" stroke={accent} strokeWidth="2" />
          <path d="M0 72 L28 60 51 68 78 39 100 48 127 32 149 49 177 25 201 37 230 20 258 32 285 12 320 24 L320 100 L0 100Z" fill={`url(#${gradientId})`} opacity=".17" />
        </svg>
      </div>
      <div className="visual-data"><i /><i /><i /><i /><i /></div>
    </div>
  );
}

function Header() {
  const [menuOpen, setMenuOpen] = useState(false);
  return <header className="public-header"><div className="public-header-inner"><Brand /><button className="menu-toggle" type="button" aria-expanded={menuOpen} aria-label={menuOpen ? "Close navigation" : "Open navigation"} onClick={() => setMenuOpen(!menuOpen)}><span /><span /></button><nav className={menuOpen ? "public-nav open" : "public-nav"} aria-label="Main navigation"><a href="/">Home</a><a href="/platform">Platform</a><a href="/markets">Markets</a><a href="/features">Analytics</a><a href="/technology">Technology</a><a href="/about">About</a><div className="nav-actions"><a className="login-link" href="/login">Login</a><a className="button button-green nav-cta" href="/app">Launch App <span>↗</span></a></div></nav></div></header>;
}

function Footer() {
  return <footer className="public-footer"><div className="footer-main"><div className="footer-brand"><Brand /><p>Institutional market analytics.<br />Built for more informed workflows.</p></div><div><h3>Platform</h3><a href="/platform">Overview</a><a href="/features">Features</a><a href="/markets">Markets</a><a href="/technology">Technology</a></div><div><h3>Explore</h3><a href="/app">Launch application</a><a href="/login">Sign in</a><a href="/register">Create account</a><a href="/about">About AXEN</a></div><div><h3>Information</h3><a href="mailto:contact@axen.trade">Contact</a><a href="mailto:contact@axen.trade?subject=Privacy%20policy">Privacy Policy</a><a href="mailto:contact@axen.trade?subject=Terms%20of%20service">Terms of Service</a><a href="#risk-disclosure">Risk Disclosure</a></div></div><div className="risk-disclosure" id="risk-disclosure"><b>Risk disclosure</b><p>Trading in CFDs, foreign exchange, futures, and other leveraged products involves a high level of risk and may not be suitable for all investors. You could lose some or all of your invested capital. AXEN provides analytical and workflow tools, not investment advice. Market data may be delayed, incomplete, or unavailable; past performance and simulated results are not reliable indicators of future results. Verify instrument availability, pricing, and trading conditions with your broker.</p></div><div className="footer-bottom"><span>© {new Date().getFullYear()} AXEN ORDER FLOW PRO</span><span>Tools for analysis. Decisions remain yours.</span></div></footer>;
}

function HomePage() {
  return <div className="access-page">
    <header className="access-header"><Brand /><a href="/login">Sign in <span>↗</span></a></header>
    <main className="access-layout">
      <section className="access-copy">
        <span className="section-index">AI-POWERED CRYPTO CHART ANALYSIS</span>
        <h1>Read the market<br /><span>beneath the chart.</span></h1>
        <p>Explore live crypto charts, order flow, liquidity, and AI-assisted market context in one focused workspace.</p>
        <div className="access-capabilities"><span><i /> Live charting</span><span><i /> Order-flow analytics</span><span><i /> AI-assisted context</span></div>
        <a className="access-preview-link" href="/platform">Explore platform details <span>↗</span></a>
      </section>
      <LoginPage register landing />
    </main>
    <footer className="access-footer"><span>Educational information only · Not financial or investment advice</span><div><a href="mailto:contact@axen.trade">Contact</a><a href="mailto:contact@axen.trade?subject=Terms%20of%20service">Terms</a><a href="mailto:contact@axen.trade?subject=Privacy%20policy">Privacy</a><span>© {new Date().getFullYear()} AXEN</span></div></footer>
  </div>;
}

function FeatureSection({ compact }: { compact: boolean }) {
  const displayed = compact ? features.slice(0, 6) : features;
  return <section className="features-section section-wrap" id="features"><div className="section-heading"><span className="section-index">03 / PLATFORM FEATURES</span><h2>Designed for analytical depth.<br /><span>Made for clear workflows.</span></h2><p>Purpose-built tools bring complementary views of the market into a single analytical environment.</p></div><div className="feature-grid">{displayed.map(([id, title, short, detail], index) => <article className="feature-card" id={id} key={id}><FeatureVisual index={index} /><div className="feature-copy"><span className="feature-number">0{index + 1} / ANALYTICS</span><h3>{title}</h3><p className="feature-short">{short}</p><p className="feature-detail">{detail}</p><a href={`/features#${id}`} className="text-link">Explore feature <span>↗</span></a></div></article>)}</div>{compact && <a className="button button-outline feature-all" href="/features">Explore all features <span>↗</span></a>}</section>;
}

function IntelligenceSection() {
  return <section className="intelligence-section" id="intelligence"><div className="section-wrap intelligence-inner"><div className="intelligence-copy"><span className="section-index">05 / MARKET INTELLIGENCE</span><h2>SEE BEYOND<br /><span>PRICE.</span></h2><p>Bring market structure, timeframe context, and order flow together. AI can help organize analysis—it does not predict outcomes or replace your judgment.</p><a href="/features#ai-analytics" className="text-link">Explore analytics <span>↗</span></a></div><div className="intelligence-list">{["Market Regime Detection", "Multi-Timeframe Analysis", "Liquidity Intelligence", "Order Flow Confluence", "AI Market Analytics"].map((item, i) => <div className="intelligence-item" key={item}><span>0{i + 1}</span><b>{item}</b><i>↗</i></div>)}</div></div></section>;
}

function TechnologySection() {
  return <section className="technology-section section-wrap" id="technology"><div className="section-heading"><span className="section-index">06 / TECHNOLOGY & SECURITY</span><h2>Infrastructure for<br /><span>considered analysis.</span></h2><p>Purpose-built market data and visualization workflows, with connection status visible to the user.</p></div><div className="technology-grid">{[["01", "Real-time data architecture", "Streaming public Binance market data with clear connection and availability states."], ["02", "Broker connectors", "MT5 connections for supported Vantage and Exness terminals; a local connector is required for live terminal data."], ["03", "Custom chart rendering", "Purpose-built chart engine for candles, drawings, indicators, and market overlays."], ["04", "Data processing", "Market events are organized into analytical views such as footprint, volume profile, and CVD."], ["05", "Risk-aware workflows", "Paper trading and configured risk limits support workflow review; neither removes trading risk."], ["06", "Secure account connections", "Account access uses the existing authentication API. Never share broker passwords or secret keys with AXEN support."]].map(([number, title, text]) => <article key={number}><span>{number}</span><h3>{title}</h3><p>{text}</p></article>)}</div><p className="fine-print">Security controls and operational availability depend on deployment configuration. No certification or regulatory approval is implied.</p></section>;
}

function CoveragePage() {
  return <div className="subpage section-wrap"><span className="section-index">MARKET COVERAGE</span><h1>Market access,<br /><span>with the status made clear.</span></h1><p className="subpage-lead">Explore supported market data and broker connector workflows. Data access is distinct from trade execution.</p><div className="market-cards"><article className="market-card"><div className="market-card-top"><span className="market-symbol">B</span><span className="status-pill status-available"><i /> DATA AVAILABLE</span></div><h3>Binance Spot & USD-M Futures</h3><p>Public market streams support the existing market view, order book, and order-flow analytics.</p><div className="market-list"><span>Spot symbols from public market API</span><span>USD-M Futures symbols from public market API</span><span>Trade and depth analytics where available</span></div><a href="/app" className="text-link">Open application <span>↗</span></a></article><article className="market-card market-card-muted"><div className="market-card-top"><span className="market-symbol mt5-mark">MT5</span><span className="status-pill status-connector"><i /> REQUIRES SETUP</span></div><h3>Forex & CFD through MT5</h3><p>Connector-supported broker accounts provide terminal instruments and data after configuration.</p><div className="market-list"><span>Vantage MT5 · connector supported</span><span>Exness MT5 · connector supported</span><span>Forex, gold, indices, energy, and other broker instruments</span></div><a href="/app" className="text-link">Manage MT5 connections <span>↗</span></a></article></div><aside className="notice-panel"><b>Connection status matters.</b><p>Broker support means the app can register a supported connector. It does not mean a broker account is connected or supplying live data. Instrument availability varies by broker and jurisdiction.</p></aside></div>;
}

function AboutPage() {
  return <div className="subpage section-wrap"><span className="section-index">ABOUT AXEN</span><h1>Market complexity,<br /><span>made more legible.</span></h1><p className="subpage-lead">AXEN ORDER FLOW PRO is an analytical trading platform bringing market data, order-flow visualization, charting, and structured trading workflows into one environment.</p><div className="about-grid"><article><span>OUR APPROACH</span><h2>Clarity over noise.</h2><p>We build tools that make market structure and analytical context easier to inspect—without presenting analysis as certainty.</p></article><article><span>OUR PRINCIPLE</span><h2>Tools, not promises.</h2><p>AXEN does not guarantee outcomes or offer personalized investment advice. Trading decisions and risk remain with each user.</p></article></div><a className="button button-green" href="/platform">Explore the platform <span>↗</span></a></div>;
}

function LoginPage({ register, landing = false }: { register: boolean; landing?: boolean }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(getApiUrl(`/api/v1/auth/${register ? "register" : "login"}`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const payload = await response.json() as { access_token?: string; detail?: string };
      if (!response.ok) throw new Error(payload.detail || `Request failed (${response.status})`);
      if (register) {
        setMessage("Account created. Sign in to continue.");
        window.location.assign("/login");
      } else {
        if (!payload.access_token) throw new Error("The authentication service did not return an access token.");
        localStorage.setItem("axen-access-token", payload.access_token);
        window.location.assign("/app");
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to complete your request.");
    } finally {
      setBusy(false);
    }
  }
  const card = <div className={landing ? "auth-card access-card" : "auth-card"}>
    {!landing && <Brand />}
    <span className="section-index">{register ? "CREATE YOUR ACCOUNT" : "WELCOME BACK"}</span>
    {landing ? <h2>Get started with AXEN.</h2> : <h1>{register ? "Start with a clearer view." : "Your market workspace awaits."}</h1>}
    <p>{register ? "Create an account to access the market analysis workspace." : "Sign in to continue to AXEN ORDER FLOW PRO."}</p>
    <form onSubmit={submit}>
      <label htmlFor="auth-email">Email address</label>
      <input id="auth-email" type="email" autoComplete="email" required minLength={3} maxLength={320} value={email} onChange={(event) => setEmail(event.target.value)} />
      <label htmlFor="auth-password">Password</label>
      <input id="auth-password" type="password" autoComplete={register ? "new-password" : "current-password"} required minLength={register ? 12 : 1} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} />
      {register && <small>Use at least 12 characters.</small>}
      <button className="button button-green" type="submit" disabled={busy}>{busy ? "Please wait…" : register ? "Create account" : "Sign in"} <span>↗</span></button>
    </form>
    {message && <p className="auth-message" role="status">{message}</p>}
    <p className="auth-switch">{register ? "Already have an account?" : "New to AXEN?"} <a href={register ? "/login" : "/register"}>{register ? "Sign in" : "Create account"}</a></p>
    {landing ? <small className="access-terms">Educational information only. Trading involves risk.</small> : <a className="auth-back" href="/">← Back to AXEN</a>}
  </div>;
  return landing ? card : <div className="auth-page">{card}</div>;
}

export function PublicSite() {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  const isRegister = path === "/register";
  const isLogin = path === "/login";
  const isAuth = isRegister || isLogin;
  return <div className="public-site">{isAuth ? <LoginPage register={isRegister} /> : path === "/" ? <HomePage /> : <><Header />{path === "/markets" ? <CoveragePage /> : path === "/about" ? <AboutPage /> : path === "/platform" ? <><div className="subpage section-wrap"><span className="section-index">PLATFORM OVERVIEW</span><h1>One workspace.<br /><span>Multiple market perspectives.</span></h1><p className="subpage-lead">Explore charting, order-flow analytics, market coverage, and structured workflows in AXEN ORDER FLOW PRO.</p></div><FeatureSection compact /><IntelligenceSection /><TechnologySection /></> : path === "/technology" ? <TechnologySection /> : <><div className="subpage section-wrap"><span className="section-index">ANALYTICS DIRECTORY</span><h1>Tools for a deeper<br /><span>read of the market.</span></h1><p className="subpage-lead">Explore charting, order flow, market context, and workflow features.</p></div><FeatureSection compact={false} /></>}<Footer /></>}</div>;
}
