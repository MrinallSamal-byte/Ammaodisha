import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { PublicApp } from "./components/PublicApp";
import { backend } from "./services/backend";
import { t, useLang } from "./services/i18n";
import { loadSnapshot, saveSnapshot } from "./services/snapshot";
import type { CivicData, RealtimeConnectionStatus } from "./types/domain";

interface RouteHistoryState {
  returnProfile?: { id: string; type: "ward" | "mla" | "mp" } | null;
  returnReportId?: string;
}

const AdminPanel = lazy(async () => ({ default: (await import("./components/AdminPanel")).AdminPanel }));

function safeDecode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseRoute(pathname: string) {
  const parts = pathname.split("/").filter(Boolean);
  if (!parts.length || parts[0] === "admin") return null;
  if (["report", "ward", "mla", "mp"].includes(parts[0]) && parts[1]) {
    return { type: parts[0] as "report" | "ward" | "mla" | "mp", id: safeDecode(parts.slice(1).join("/")) };
  }
  return null;
}

export default function App() {
  const [data, setData] = useState<CivicData | null>(null);
  const [error, setError] = useState("");
  const [path, setPath] = useState(() => window.location.pathname);
  const [routeState, setRouteState] = useState<RouteHistoryState>(() => (window.history.state ?? {}) as RouteHistoryState);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);
  const [connStatus, setConnStatus] = useState<RealtimeConnectionStatus>("live");
  const [showingSaved, setShowingSaved] = useState(false);
  const isAdmin = path === "/admin";
  useLang();

  // Skip the civic-data fetch entirely when on the admin route — the admin panel
  // has its own data loading and does not depend on CivicData.
  useEffect(() => {
    if (isAdmin) return;

    let cancelled = false;

    backend
      .fetchCivicData()
      .then((nextData) => {
        if (cancelled) return;
        setData(nextData);
        setLastRefreshedAt(new Date().toISOString());
        void saveSnapshot(nextData);
      })
      .catch(async (caught) => {
        const snapshot = await loadSnapshot();
        if (cancelled) return;
        if (snapshot) {
          setData(snapshot.data);
          setLastRefreshedAt(snapshot.savedAt);
          setShowingSaved(true);
          return;
        }
        setError(caught instanceof Error ? caught.message : "Unable to load civic data.");
      });

    // Subscribe to DB changes so admin approve/reject decisions and cleanup
    // approvals are reflected on the public map without a manual refresh.
    const refresh = () => {
      if (cancelled) return;
      backend
        .fetchReports()
        .then((nextReports) => {
          if (cancelled) return;
          setData((prev) => {
            if (!prev) return prev;
            const next = { ...prev, reports: nextReports };
            void saveSnapshot(next);
            return next;
          });
          setLastRefreshedAt(new Date().toISOString());
          setShowingSaved(false);
        })
        .catch(() => { /* silent — stale data is better than a crash */ });
    };
    const unsubscribe = backend.subscribeToChanges(refresh, setConnStatus);
    window.addEventListener("online", refresh);

    return () => {
      cancelled = true;
      window.removeEventListener("online", refresh);
      unsubscribe();
    };
  }, [isAdmin]);

  useEffect(() => {
    const onPop = () => {
      setPath(window.location.pathname);
      setRouteState((window.history.state ?? {}) as RouteHistoryState);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = useCallback((nextPath: string, state: RouteHistoryState = {}) => {
    window.history.pushState(state, "", nextPath);
    setPath(nextPath);
    setRouteState(state);
  }, []);

  const routeSelection = useMemo(() => parseRoute(path), [path]);
  const [autoOpenReport] = useState(() => new URLSearchParams(window.location.search).get("action") === "report");

  // Admin panel is independent — render before any civic-data guards.
  if (isAdmin) {
    return (
      <Suspense
        fallback={
          <main className="loading-state">
            <img src="/logo.png" alt="Amma Odisha" />
            <p>{t("app.loadingAdmin")}</p>
          </main>
        }
      >
        <AdminPanel />
      </Suspense>
    );
  }

  if (error) {
    return (
      <main className="loading-state">
        <img src="/logo.png" alt="Amma Odisha" />
        <h1>{t("app.loadErrorTitle")}</h1>
        <p>{t("app.loadErrorBody")}<br /><small>{error}</small></p>
        <button onClick={() => location.reload()}>{t("app.reload")}</button>
      </main>
    );
  }

  if (!data) {
    return (
      <main className="loading-state">
        <img src="/logo.png" alt="Amma Odisha" />
        <p role="status">{t("app.loading")}</p>
        <span className="loading-progress" aria-hidden="true" />
        <div className="loading-skeleton-list" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
      </main>
    );
  }

  return (
    <PublicApp
      autoOpenReport={autoOpenReport}
      connectionStatus={connStatus}
      data={data}
      lastRefreshedAt={lastRefreshedAt}
      showingSavedData={showingSaved}
      onSuccessfulRefresh={() => {
        setLastRefreshedAt(new Date().toISOString());
        setShowingSaved(false);
      }}
      routeSelection={routeSelection}
      routeState={routeState}
      onDataChange={setData}
      navigate={navigate}
    />
  );
}
