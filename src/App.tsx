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
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loadingSlow, setLoadingSlow] = useState(false);
  const isAdmin = path === "/admin";
  useLang();

  // Skip the civic-data fetch entirely when on the admin route — the admin panel
  // has its own data loading and does not depend on CivicData.
  useEffect(() => {
    if (isAdmin) return;

    let cancelled = false;

    // Supabase queries have no built-in timeout, so a stalled network would
    // otherwise leave the skeleton on screen forever. Race the load against
    // a deadline: on timeout we fall through to the saved snapshot (or the
    // error screen with Retry) instead of hanging.
    const LOAD_TIMEOUT_MS = 12_000;
    const slowTimer = globalThis.setTimeout(() => {
      if (!cancelled) setLoadingSlow(true);
    }, 6_000);
    let deadlineTimer: ReturnType<typeof globalThis.setTimeout> | undefined;
    const loadWithDeadline = Promise.race([
      backend.fetchCivicData(),
      new Promise<never>((_, reject) => {
        deadlineTimer = globalThis.setTimeout(() => reject(new Error(t("app.loadTimeout"))), LOAD_TIMEOUT_MS);
      })
    ]);

    loadWithDeadline
      .then((nextData) => {
        if (cancelled) return;
        globalThis.clearTimeout(slowTimer);
        globalThis.clearTimeout(deadlineTimer);
        setLoadingSlow(false);
        setData(nextData);
        setLastRefreshedAt(new Date().toISOString());
        void saveSnapshot(nextData);
      })
      .catch(async (caught) => {
        globalThis.clearTimeout(slowTimer);
        globalThis.clearTimeout(deadlineTimer);
        const snapshot = await loadSnapshot();
        if (cancelled) return;
        setLoadingSlow(false);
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
            const next = { ...prev, reports: nextReports, reportsTruncated: backend.reportsTruncated?.() ?? prev.reportsTruncated };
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
      globalThis.clearTimeout(slowTimer);
      globalThis.clearTimeout(deadlineTimer);
      window.removeEventListener("online", refresh);
      unsubscribe();
    };
  }, [isAdmin, loadAttempt]);

  useEffect(() => {
    const onPop = () => {
      setPath(window.location.pathname);
      setRouteState((window.history.state ?? {}) as RouteHistoryState);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = useCallback((nextPath: string, state: RouteHistoryState = {}, options: { replace?: boolean } = {}) => {
    if (options.replace) window.history.replaceState(state, "", nextPath);
    else window.history.pushState(state, "", nextPath);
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
        <button
          onClick={() => {
            setError("");
            setLoadingSlow(false);
            setLoadAttempt((attempt) => attempt + 1);
          }}
        >
          {t("action.retry")}
        </button>
      </main>
    );
  }

  if (!data) {
    return (
      <main className="loading-state">
        <img src="/logo.png" alt="Amma Odisha" />
        <p role="status">{t("app.loading")}</p>
        {loadingSlow && <p className="loading-slow-hint">{t("app.loadingSlow")}</p>}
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
