import { lazy, Suspense } from "react";
import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PublicSite } from "./PublicSite";
import "./styles.css";
import "./public-site.css";

const queryClient = new QueryClient();
const isApplication = window.location.pathname.replace(/\/+$/, "") === "/app";
const App = lazy(() => import("./App").then(({ App: Application }) => ({ default: Application })));

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {isApplication ? (
      <QueryClientProvider client={queryClient}>
        <Suspense fallback={<div className="app-loading" role="status">Loading AXEN platform…</div>}>
          <App />
        </Suspense>
      </QueryClientProvider>
    ) : (
      <PublicSite />
    )}
  </React.StrictMode>,
);
