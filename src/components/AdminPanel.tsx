import clsx from "clsx";
import {
  ArrowUp,
  ChevronDown,
  CheckCircle2,
  CircleCheck,
  CircleX,
  Eye,
  EyeOff,
  Camera,
  ExternalLink,
  LoaderCircle,
  LogOut,
  RefreshCw,
  ShieldAlert,
  X
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { backend } from "../services/backend";
import { SEVERITY } from "../services/constants";
import { LOCAL_REPORT_PHOTO_FALLBACK_URL, ODISHA_GARBAGE_FALLBACK_IMAGE } from "../services/report-images";
import { timeAgo } from "../services/time";
import type { AdminStats, GarbageReport, ModerationStatus } from "../types/domain";

// Admin key is stored in sessionStorage (not localStorage) so it is cleared
// when the browser tab is closed — it should not persist across sessions.
const SESSION_KEY = "nk_admin_key";

function readSessionValue(key: string) {
  try {
    return sessionStorage.getItem(key) || "";
  } catch {
    return "";
  }
}

function writeSessionValue(key: string, value: string) {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Ignore storage write failures.
  }
}

function removeSessionValue(key: string) {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Ignore storage write failures.
  }
}

const tabs: { key: ModerationStatus; label: string }[] = [
  { key: "flagged", label: "Flagged" },
  { key: "rejected", label: "Rejected" },
  { key: "approved", label: "Approved" }
];

const reasonLabels: Record<string, string> = {
  safesearch_failed: "NSFW detected",
  not_civic_issue: "not civic issue",
  abusive_text: "abusive language",
  suspicious_text: "suspicious text",
  potential_duplicate: "potential duplicate",
  pending_review: "pending review"
};

const REJECT_PRESETS = ["Spam", "Duplicate", "Unverifiable photo", "Wrong location", "Other"];

type StatsDelta = Partial<Record<"total" | ModerationStatus, number>>;
type UndoEntry = { report: GarbageReport; index: number; tab: ModerationStatus };

function parseQueuePayload(payload: { reports: GarbageReport[]; hasMore: boolean; queueVersion?: string }): {
  reports: GarbageReport[];
  hasMore: boolean;
  queueVersion?: string;
} {
  return { reports: payload.reports ?? [], hasMore: Boolean(payload.hasMore), queueVersion: payload.queueVersion };
}

function composeReason(preset: string, note: string) {
  const trimmed = note.trim();
  return trimmed ? `${preset}: ${trimmed}` : preset;
}

function formatDuration(fromIso: string, toIso: string) {
  const start = new Date(fromIso).getTime();
  const end = new Date(toIso).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return "";
  const minutes = Math.floor((end - start) / 60_000);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

const MIN_TAB_SWIPE_PX = 72;
const HORIZONTAL_SWIPE_RATIO = 1.5;

export function AdminPanel() {
  const [adminKey, setAdminKey] = useState(() => readSessionValue(SESSION_KEY));
  const [showAdminKey, setShowAdminKey] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [list, setList] = useState<GarbageReport[]>([]);
  const queueListRef = useRef<GarbageReport[]>([]);
  useEffect(() => {
    queueListRef.current = list;
  }, [list]);
  const [hasMore, setHasMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [activeTab, setActiveTab] = useState<ModerationStatus>("flagged");
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [actionError, setActionError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const [showTop, setShowTop] = useState(false);
  const [focusIndex, setFocusIndex] = useState(-1);
  const [rejectPopoverId, setRejectPopoverId] = useState<string | null>(null);
  const [undoEntry, setUndoEntry] = useState<UndoEntry | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const activeTabRef = useRef<ModerationStatus>(activeTab);

  const fetchQueuePage = useCallback(async (key: string, pageOffset: number, status: ModerationStatus) => {
    const payload = await backend.adminQueue(key, pageOffset, status);
    return parseQueuePayload(payload);
  }, []);

  const adjustStats = useCallback((delta: StatsDelta) => {
    setStats((current) => {
      if (!current) return current;
      const next = { ...current };
      (Object.keys(delta) as ("total" | ModerationStatus)[]).forEach((key) => {
        next[key] = Math.max(0, (next[key] ?? 0) + (delta[key] ?? 0));
      });
      return next;
    });
  }, []);

  const refreshStatsSilently = useCallback((key: string) => {
    backend.adminStats(key).then((nextStats) => setStats(nextStats)).catch(() => undefined);
  }, []);

  const loadQueue = useCallback(
    async (status: ModerationStatus, key = adminKey, options: { silent?: boolean } = {}) => {
      if (!options.silent) {
        setLoading(true);
        setActionError("");
        setList([]);
        setHasMore(false);
        setOffset(0);
        setFocusIndex(-1);
        setRejectPopoverId(null);
        setUndoEntry(null);
      }
      try {
        const [page, nextStats] = await Promise.all([fetchQueuePage(key, 0, status), backend.adminStats(key)]);
        if (activeTabRef.current === status) {
          if (options.silent && page.hasMore) {
            const loadedCount = queueListRef.current.length;
            const pageSize = Math.max(1, page.reports.length);
            if (loadedCount >= pageSize) {
              // Rows beyond page 1 are loaded: a page-0-only merge would
              // strand rows moderated elsewhere (stale cards) and misalign
              // the offset, skipping unseen reports. Refetch every loaded
              // page and replace with server truth (silent: no skeleton).
              const all = [...page.reports];
              const seenIds = new Set(all.map((report) => report.id));
              let lastHasMore: boolean = page.hasMore;
              // Stride by pageSize-1 so every transition overlaps by one
              // row. Exactly one duplicate per fetch is expected; anything
              // else means the queue mutated between fetches (a fetched row
              // deleted → 0 duplicates, a head insertion → 2) and offsets
              // can no longer be trusted — abort and let the next refresh
              // reconcile instead of dropping/skipping a row.
              const extraFetches = loadedCount > pageSize ? Math.ceil((loadedCount - pageSize) / (pageSize - 1)) : 0;
              const queueToken = page.queueVersion;
              for (let pageIndex = 1; pageIndex <= extraFetches; pageIndex += 1) {
                const extra = await fetchQueuePage(key, pageIndex * (pageSize - 1), status);
                // Membership changed between fetches (insert/delete/flip):
                // offsets can no longer be trusted — abort. This catches
                // net-zero pairs that per-fetch anchor checks cannot see.
                if (queueToken !== undefined && extra.queueVersion !== queueToken) return;
                const prevLastId = all[all.length - 1]?.id;
                let duplicateCount = 0;
                for (const report of extra.reports) {
                  if (seenIds.has(report.id)) {
                    duplicateCount += 1;
                  } else {
                    seenIds.add(report.id);
                    all.push(report);
                  }
                }
                lastHasMore = extra.hasMore;
                // The overlap row must be FIRST in the fetch (anchor), not
                // merely present: an insertion exactly at the offset would
                // otherwise pass the count check with corrupted order, and
                // a net-zero delete+insert would pass it with a stale row.
                if (extra.reports.length === 0 || duplicateCount !== 1 || extra.reports[0]?.id !== prevLastId) return;
                if (!extra.hasMore) break;
              }
              // The moderator may have switched tabs while pages were in
              // flight — never write the old tab's rows under the new tab.
              if (activeTabRef.current !== status) return;
              // The list itself changed under the loop (Load-more appends or
              // approvals): abort and let the next refresh reconcile.
              if (queueListRef.current.length !== loadedCount) return;
              // Final token check on the head window: catches membership
              // changes landing after the last stride fetch. Only a
              // mutation after this fetch can still slip through — a
              // ~1-RTT window that self-heals on the next refresh.
              if (queueToken !== undefined) {
                const head = await fetchQueuePage(key, 0, status);
                if (head.queueVersion !== queueToken) return;
                // The edge computes rows and token in two queries; a
                // mutation between them makes token0 post-mutation while
                // page0 rows are pre-mutation. Comparing head ids (fetched
                // atomically-enough later) against page0 catches that gap.
                // Length equality matters: a suffix shrink makes head a
                // strict prefix of page and every() vacuously true.
                if (head.reports.length !== page.reports.length) return;
                if (!head.reports.every((report, index) => page.reports[index]?.id === report.id)) return;
                if (activeTabRef.current !== status) return;
                if (queueListRef.current.length !== loadedCount) return;
              }
              // Never silently expand beyond what was loaded.
              const bounded = all.slice(0, loadedCount);
              setList(bounded);
              setOffset(bounded.length);
              setHasMore(lastHasMore || all.length > bounded.length);
            } else {
              // Everything loaded fits inside the page just fetched, so that
              // page is the server truth. Merging would keep rows moderated
              // elsewhere and push the offset past reports not yet seen.
              setList(page.reports);
              setOffset(page.reports.length);
              setHasMore(page.hasMore);
            }
          } else {
            // The whole queue fits on one page: replace, so reports moderated
            // elsewhere drop out instead of lingering.
            setList(page.reports);
            setHasMore(page.hasMore);
            setOffset(page.reports.length);
          }
        }
        setStats(nextStats);
      } catch (caught) {
        if (options.silent) {
          console.warn("Admin queue refresh failed", caught);
          return;
        }
        setActionError(caught instanceof Error ? caught.message : "Failed to load queue. Please refresh.");
      } finally {
        if (!options.silent) setLoading(false);
      }
    },
    [adminKey, fetchQueuePage]
  );

  const loadMore = async () => {
    if (loadingMore || !hasMore) return;
    const tabAtCall = activeTab;
    setLoadingMore(true);
    setActionError("");
    try {
      const page = await fetchQueuePage(adminKey, offset, tabAtCall);
      // Tab switched while in flight: never append the old tab's rows.
      if (activeTabRef.current !== tabAtCall) return;
      setList((current) => {
        const knownIds = new Set(current.map((report) => report.id));
        const appended = page.reports.filter((report) => !knownIds.has(report.id));
        const next = [...current, ...appended];
        // Offset = resulting list length: an absolute value from the fetched
        // offset would lose decrements from approvals made mid-flight.
        setOffset(next.length);
        return next;
      });
      setHasMore(page.hasMore);
    } catch (caught) {
      if (activeTabRef.current === tabAtCall) {
        setActionError(caught instanceof Error ? caught.message : "Failed to load more reports.");
      }
    } finally {
      setLoadingMore(false);
    }
  };

  const login = async (key = adminKey) => {
    if (loading) return;
    setLoading(true);
    setLoginError("");
    try {
      const nextStats = await backend.adminStats(key);
      writeSessionValue(SESSION_KEY, key);
      setAdminKey(key);
      setStats(nextStats);
      setIsLoggedIn(true);
      await loadQueue(activeTab, key);
    } catch (caught) {
      removeSessionValue(SESSION_KEY);
      const message = caught instanceof Error ? caught.message.toLowerCase() : "";
      setLoginError(
        ["timed out", "timeout", "fetch", "network", "unavailable", "failed to load"].some((needle) => message.includes(needle))
          ? "Couldn't reach the moderation service. Check your connection and try again."
          : "That admin key did not work. Check the key and try again."
      );
    } finally {
      setLoading(false);
    }
  };

  // Attempt to restore a persisted admin session silently. On failure (e.g.
  // the key expired or was rotated) we clear it so the login form is shown
  // instead of leaving the user stuck on a blank screen.
  useEffect(() => {
    const key = readSessionValue(SESSION_KEY);
    if (!key) return;
    backend.adminStats(key).then((nextStats) => {
      setAdminKey(key);
      setStats(nextStats);
      setIsLoggedIn(true);
      return loadQueue("flagged", key);
    }).catch(() => {
      // Key is stale — remove it and explain why the login form is showing.
      removeSessionValue(SESSION_KEY);
      setLoginError("Your session has expired. Please log in again.");
    });
  // loadQueue is stable enough for a one-time mount effect; the key is passed
  // explicitly so there is no stale-closure risk here.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const approveReport = useCallback(
    async (report: GarbageReport) => {
      if (busyId || bulkBusy) return;
      setBusyId(report.id);
      setActionError("");
      try {
        await backend.moderateReport(adminKey, report.id, "approved", { expectedStatus: activeTab });
        setList((current) => current.filter((item) => item.id !== report.id));
        setOffset((current) => Math.max(0, current - 1));
        setFocusIndex((current) => (current >= list.length - 1 ? list.length - 2 : current));
        adjustStats(activeTab === "rejected" ? { rejected: -1, approved: 1 } : { flagged: -1, approved: 1 });
        refreshStatsSilently(adminKey);
      } catch (caught) {
        setActionError(caught instanceof Error ? caught.message : "Action failed. Please try again.");
      } finally {
        setBusyId(null);
      }
    },
    [busyId, bulkBusy, list.length, activeTab, adminKey, adjustStats, refreshStatsSilently]
  );

  const confirmReject = async (report: GarbageReport, reason: string) => {
    if (busyId || bulkBusy) return;
    setBusyId(report.id);
    setActionError("");
    const index = list.findIndex((item) => item.id === report.id);
    try {
      await backend.moderateReport(
        adminKey,
        report.id,
        "rejected",
        reason ? { rejectionReason: reason, expectedStatus: activeTab } : { expectedStatus: activeTab }
      );
      setRejectPopoverId(null);
      // Rejecting a cleanup proof keeps the report itself approved and discards
      // the pending-cleanup state server-side, so there is nothing to undo.
      const isCleanupProof = report.moderation_metadata?.cleanup_pending === true;
      setUndoEntry(isCleanupProof ? null : { report, index: index < 0 ? 0 : index, tab: activeTab });
      setList((current) => current.filter((item) => item.id !== report.id));
      setOffset((current) => Math.max(0, current - 1));
      setFocusIndex((current) => (current >= list.length - 1 ? list.length - 2 : current));
      adjustStats(
        isCleanupProof
          ? { flagged: -1, approved: 1 }
          : activeTab === "approved"
            ? { approved: -1, rejected: 1 }
            : { flagged: -1, rejected: 1 }
      );
      refreshStatsSilently(adminKey);
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : "Action failed. Please try again.");
    } finally {
      setBusyId(null);
    }
  };

  const undoReject = async () => {
    const entry = undoEntry;
    if (!entry) return;
    setUndoEntry(null);
    setActionError("");
    try {
      // Put the report back where it was. Approving here would publish a report
      // that was only ever waiting for review.
      await backend.moderateReport(adminKey, entry.report.id, entry.tab, { expectedStatus: "rejected" });
      if (entry.tab === activeTabRef.current) {
        setList((current) => {
          const next = current.filter((item) => item.id !== entry.report.id);
          next.splice(Math.min(entry.index, next.length), 0, entry.report);
          return next;
        });
        setOffset((current) => current + 1);
      }
      adjustStats(entry.tab === "approved" ? { rejected: -1, approved: 1 } : { rejected: -1, flagged: 1 });
      refreshStatsSilently(adminKey);
    } catch (caught) {
      setUndoEntry(entry);
      setActionError(caught instanceof Error ? caught.message : "Undo failed. Please try again.");
    }
  };

  const approveAll = async () => {
    const ids = list.map((report) => report.id);
    if (!ids.length) return;
    if (!window.confirm(`Approve the ${ids.length} loaded flagged reports?${hasMore ? " More are still queued after these." : ""}`)) return;
    setBulkBusy(true);
    setActionError("");
    try {
      await backend.bulkModerate(adminKey, ids, "approved", { expectedStatus: activeTab });
      // Refetch page 0 so list/offset/hasMore/stats all reflect the server
      // queue again — clearing locally would strand the offset past the
      // remaining reports.
      setFocusIndex(-1);
      await loadQueue(activeTab, adminKey);
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : "Bulk approve failed. Please try again.");
      // Partial conflicts may have applied server-side; reconcile the list.
      void loadQueue(activeTab, adminKey, { silent: true });
    } finally {
      setBulkBusy(false);
    }
  };

  const swapDuplicateAction = async (report: GarbageReport, original: GarbageReport) => {
    if (busyId || bulkBusy) return;
    if (!window.confirm("Keep this report and reject the existing duplicate?")) return;
    setBusyId(report.id);
    setActionError("");
    try {
      await backend.swapDuplicate(adminKey, report.id, original.id);
      // Both rows leave the flagged queue server-side; drop both locally
      // (the original is in the loaded list whenever this button renders).
      const removedCount = list.filter((item) => item.id === report.id || item.id === original.id).length;
      setList((current) => current.filter((item) => item.id !== report.id && item.id !== original.id));
      setOffset((current) => Math.max(0, current - removedCount));
      refreshStatsSilently(adminKey);
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : "Duplicate action failed. Please try again.");
    } finally {
      setBusyId(null);
    }
  };

  const rejectBothAction = async (report: GarbageReport, original: GarbageReport) => {
    if (busyId || bulkBusy) return;
    if (!window.confirm("Reject both this report and the existing duplicate?")) return;
    setBusyId(report.id);
    setActionError("");
    try {
      await backend.rejectBoth(adminKey, report.id, original.id);
      const removedCount = list.filter((item) => item.id === report.id || item.id === original.id).length;
      setList((current) => current.filter((item) => item.id !== report.id && item.id !== original.id));
      setOffset((current) => Math.max(0, current - removedCount));
      refreshStatsSilently(adminKey);
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : "Duplicate action failed. Please try again.");
    } finally {
      setBusyId(null);
    }
  };

  const queue = list;
  const duplicateOriginalFor = (report: GarbageReport): GarbageReport | null =>
    report._duplicate_original ??
    (report.moderation_metadata?.duplicate_of
      ? (queue.find((item) => item.id === report.moderation_metadata?.duplicate_of) ?? null)
      : null);
  const tabCounts = useMemo(() => tabs.map((tab) => ({ ...tab, count: stats?.[tab.key] ?? 0 })), [stats]);

  const onTouchEnd = (clientX: number, clientY: number) => {
    if (touchStartRef.current === null) return;
    const diff = touchStartRef.current.x - clientX;
    const verticalDiff = Math.abs(touchStartRef.current.y - clientY);
    const horizontalDiff = Math.abs(diff);
    const index = tabs.findIndex((tab) => tab.key === activeTab);
    touchStartRef.current = null;
    if (horizontalDiff < MIN_TAB_SWIPE_PX || horizontalDiff < verticalDiff * HORIZONTAL_SWIPE_RATIO) return;
    if (diff > 0 && index < tabs.length - 1) setActiveTab(tabs[index + 1].key);
    if (diff < 0 && index > 0) setActiveTab(tabs[index - 1].key);
  };

  useEffect(() => {
    activeTabRef.current = activeTab;
    if (isLoggedIn) void loadQueue(activeTab);
  }, [activeTab, isLoggedIn, loadQueue]);

  useEffect(() => {
    if (!isLoggedIn || !adminKey) return;

    let refreshTimer: number | undefined;
    const refreshSoon = () => {
      if (document.hidden) return;
      if (refreshTimer != null) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        void loadQueue(activeTabRef.current, adminKey, { silent: true });
      }, 700);
    };
    const refreshWhenVisible = () => {
      if (!document.hidden) refreshSoon();
    };

    const unsubscribe = backend.subscribeToAdminChanges(refreshSoon);
    const pollTimer = window.setInterval(refreshWhenVisible, 60_000);
    document.addEventListener("visibilitychange", refreshWhenVisible);

    return () => {
      if (refreshTimer != null) window.clearTimeout(refreshTimer);
      window.clearInterval(pollTimer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      unsubscribe();
    };
  }, [adminKey, isLoggedIn, loadQueue]);

  useEffect(() => {
    if (!isLoggedIn) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      // Escape first: the reject popover auto-focuses its select/textarea,
      // so the input guard below would otherwise swallow Escape entirely.
      if (event.key === "Escape") {
        if (rejectPopoverId) setRejectPopoverId(null);
        else setPhoto(null);
        return;
      }
      const tag = event.target instanceof HTMLElement ? event.target.tagName.toUpperCase() : "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (rejectPopoverId || photo) return;
      if (event.key === "j" || event.key === "k") {
        setFocusIndex((current) => {
          const max = queue.length - 1;
          if (max < 0) return -1;
          if (current < 0) return event.key === "j" ? 0 : max;
          return Math.max(0, Math.min(max, current + (event.key === "j" ? 1 : -1)));
        });
        return;
      }
      if (event.key !== "a" && event.key !== "r") return;
      // Mirror the per-tab button availability: no approve on Approved,
      // no reject on Rejected.
      if (event.key === "a" && activeTab === "approved") return;
      if (event.key === "r" && activeTab === "rejected") return;
      const report = queue[focusIndex];
      if (!report) {
        // Nothing focused yet: select the first card instead of acting on
        // it — approving blindly here would publish with no undo.
        if (queue.length) setFocusIndex(0);
        return;
      }
      if (event.key === "a") void approveReport(report);
      else setRejectPopoverId(report.id);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isLoggedIn, queue, focusIndex, rejectPopoverId, photo, approveReport, activeTab]);

  if (!isLoggedIn) {
    return (
      <main className="admin-login">
        <section>
          <img src="/logo.png" alt="Amma Odisha" />
          <p className="eyebrow">Moderator workspace</p>
          <h1>Amma Odisha Moderation</h1>
          <p>Review flagged citizen reports before they appear on the public map.</p>
          <label className="admin-login-field">
            <span>Admin key</span>
            <div className="credential-row">
              <input
                type={showAdminKey ? "text" : "password"}
                value={adminKey}
                onChange={(event) => setAdminKey(event.target.value)}
                onKeyDown={(event) => event.key === "Enter" && adminKey && void login()}
                placeholder="Admin key"
                aria-invalid={Boolean(loginError)}
                aria-describedby={loginError ? "admin-login-error" : undefined}
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowAdminKey((current) => !current)}
                aria-label={showAdminKey ? "Hide admin key" : "Show admin key"}
              >
                {showAdminKey ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </label>
          {loginError && (
            <p className="warning-text" id="admin-login-error" role="alert">
              {loginError}
            </p>
          )}
          <button onClick={() => void login()} disabled={loading || !adminKey}>
            {loading ? <LoaderCircle className="spin" size={16} /> : <ShieldAlert size={16} />}
            Login
          </button>
        </section>
      </main>
    );
  }

  return (
    <main className="admin-shell">
      <header className="admin-header safe-top">
        <div>
          <img src="/logo.png" alt="Amma Odisha" style={{ height: "30px", width: "auto" }} />
          {/* Spin class targets the icon, not the button wrapper */}
          <button onClick={() => void loadQueue(activeTab)} aria-label="Refresh queue">
            <RefreshCw size={18} className={clsx(loading && "spin")} />
          </button>
        </div>
        <button
          onClick={() => {
            removeSessionValue(SESSION_KEY);
            setAdminKey("");
            setIsLoggedIn(false);
          }}
          aria-label="Logout"
        >
          <LogOut size={18} />
        </button>
      </header>
      <div
        className="admin-list"
        ref={listRef}
        onScroll={() => setShowTop((listRef.current?.scrollTop ?? 0) > 400)}
        onTouchStart={(event) => {
          if (event.touches.length !== 1) return;
          touchStartRef.current = { x: event.touches[0].clientX, y: event.touches[0].clientY };
        }}
        onTouchEnd={(event) => onTouchEnd(event.changedTouches[0].clientX, event.changedTouches[0].clientY)}
        onTouchCancel={() => {
          touchStartRef.current = null;
        }}
      >
        {stats && (
          <section className="admin-stats">
            <AdminStat label="Total" value={stats.total} color="#6B7280" />
            <AdminStat label="Flagged" value={stats.flagged} color="#F59E0B" />
            <AdminStat label="Rejected" value={stats.rejected} color="#EF4444" />
            <AdminStat label="Approved" value={stats.approved} color="#22C55E" />
          </section>
        )}
        <nav className="admin-tabs">
          {tabCounts.map((tab) => (
            <button className={clsx(activeTab === tab.key && "is-active")} onClick={() => setActiveTab(tab.key)} key={tab.key}>
              {tab.label} {tab.count > 0 ? `(${tab.count})` : ""}
            </button>
          ))}
        </nav>
        <div className="kbd-hints">
          <span><kbd>j/k</kbd> move</span>
          <span><kbd>a</kbd> approve</span>
          <span><kbd>r</kbd> reject</span>
          <span><kbd>Esc</kbd> close</span>
        </div>
        {undoEntry && (
          <div className="reject-undo-row">
            <span>Report rejected</span>
            <button className="undo-button" type="button" onClick={() => void undoReject()}>
              Undo
            </button>
          </div>
        )}
        {actionError && (
          <p className="warning-text" style={{ margin: "8px 16px", padding: "10px 12px", borderRadius: 8, background: "var(--primary-soft)" }}>
            {actionError}
          </p>
        )}
        <section className="admin-cards">
          {activeTab === "flagged" && queue.length > 3 && (
            <button className="bulk-action" onClick={() => void approveAll()} disabled={bulkBusy || busyId != null}>
              {bulkBusy ? <LoaderCircle className="spin" size={14} /> : <CircleCheck size={14} />}
              Approve loaded {queue.length} flagged
            </button>
          )}
          {loading && !queue.length ? (
            <>
              <SkeletonCard />
              <SkeletonCard />
              <SkeletonCard />
            </>
          ) : queue.length ? (
            queue.map((report, index) => (
              <ModerationCard
                key={report.id}
                report={report}
                duplicateOriginal={duplicateOriginalFor(report)}
                index={index}
                currentTab={activeTab}
                focused={index === focusIndex}
                busy={busyId === report.id || bulkBusy}
                rejectOpen={rejectPopoverId === report.id}
                onApprove={() => void approveReport(report)}
                onOpenReject={() => setRejectPopoverId(report.id)}
                onCloseReject={() => setRejectPopoverId(null)}
                onConfirmReject={(reason) => void confirmReject(report, reason)}
                onSwapDuplicate={
                  duplicateOriginalFor(report)
                    ? () => void swapDuplicateAction(report, duplicateOriginalFor(report) as GarbageReport)
                    : undefined
                }
                onRejectBoth={
                  duplicateOriginalFor(report)
                    ? () => void rejectBothAction(report, duplicateOriginalFor(report) as GarbageReport)
                    : undefined
                }
                onViewPhoto={setPhoto}
              />
            ))
          ) : (
            <div className="admin-empty">
              <CheckCircle2 size={34} />
              <p>No {activeTab} reports. Queue is clear!</p>
            </div>
          )}
          {!loading && hasMore && (
            <button className="bulk-action" onClick={() => void loadMore()} disabled={loadingMore}>
              {loadingMore ? <LoaderCircle className="spin" size={14} /> : <ChevronDown size={14} />}
              Load more
            </button>
          )}
        </section>
      </div>
      {showTop && (
        <button
          className="scroll-top"
          onClick={() =>
            listRef.current?.scrollTo({
              top: 0,
              behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"
            })
          }
          aria-label="Scroll to top"
        >
          <ArrowUp size={18} />
        </button>
      )}
      {photo && (
        <button className="photo-viewer" onClick={() => setPhoto(null)} aria-label="Close photo viewer">
          <img src={photo} alt="Report photo" />
          <span>
            <X size={20} />
          </span>
        </button>
      )}
    </main>
  );
}

function AdminStat({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div>
      <strong style={{ color }}>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

function SkeletonCard() {
  return (
    <div className="moderation-card">
      <div className="moderation-main">
        <span className="skeleton-photo" aria-hidden="true" />
        <div className="skeleton-lines" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
      </div>
    </div>
  );
}

function ModerationCard({
  report,
  duplicateOriginal,
  index,
  currentTab,
  focused,
  busy,
  rejectOpen,
  onApprove,
  onOpenReject,
  onCloseReject,
  onConfirmReject,
  onSwapDuplicate,
  onRejectBoth,
  onViewPhoto
}: {
  report: GarbageReport;
  duplicateOriginal?: GarbageReport | null;
  index: number;
  currentTab: ModerationStatus;
  focused: boolean;
  busy: boolean;
  rejectOpen: boolean;
  onApprove: () => void;
  onOpenReject: () => void;
  onCloseReject: () => void;
  onConfirmReject: (reason: string) => void;
  onSwapDuplicate?: () => void;
  onRejectBoth?: () => void;
  onViewPhoto: (url: string) => void;
}) {
  const cardRef = useRef<HTMLElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [photoRevealed, setPhotoRevealed] = useState(false);
  const [preset, setPreset] = useState(REJECT_PRESETS[0]);
  const [note, setNote] = useState("");
  const [useFallbackPhoto, setUseFallbackPhoto] = useState(() => !report.photo_url);
  const [fallbackPhotoFailed, setFallbackPhotoFailed] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);
  const severity = SEVERITY[report.severity] ?? SEVERITY.medium;
  const metadata = report.moderation_metadata ?? {};
  const reason = metadata.flag_reason || metadata.rejection_reason || "";
  const isCleanupPending = metadata.cleanup_pending === true;
  const duplicate = reason === "potential_duplicate";
  const isNsfwPhoto = reason === "safesearch_failed";
  const fullPhotoUrl = useFallbackPhoto
    ? ODISHA_GARBAGE_FALLBACK_IMAGE.photo_url
    : report.photo_url ?? ODISHA_GARBAGE_FALLBACK_IMAGE.photo_url;
  const photoUrl = fallbackPhotoFailed
    ? LOCAL_REPORT_PHOTO_FALLBACK_URL
    : !thumbFailed && report.photo_thumb_url
      ? report.photo_thumb_url
      : fullPhotoUrl;
  const isFallbackPhoto = useFallbackPhoto || fallbackPhotoFailed || !report.photo_url;
  const shouldCoverPhoto = isNsfwPhoto && !photoRevealed && !isFallbackPhoto;
  const originalProofUrl = report.photo_thumb_url || report.photo_url || ODISHA_GARBAGE_FALLBACK_IMAGE.photo_url;
  const proofUrl = report.resolved_photo_thumb_url || report.resolved_photo_url || ODISHA_GARBAGE_FALLBACK_IMAGE.photo_url;
  const mapLat = typeof report.gps_latitude === "number" ? report.gps_latitude : Number(report.latitude);
  const mapLng = typeof report.gps_longitude === "number" ? report.gps_longitude : Number(report.longitude);
  const gpsAccuracy = typeof report.gps_accuracy_meters === "number" ? report.gps_accuracy_meters : null;
  const locationSource = report.location_source ?? "";
  const moderatedAt = typeof metadata.moderated_at === "string" ? metadata.moderated_at : "";
  const moderatedAge = moderatedAt ? formatDuration(report.created_at, moderatedAt) : "";

  useEffect(() => {
    setThumbFailed(false);
    setUseFallbackPhoto(!report.photo_url);
    setFallbackPhotoFailed(false);
  }, [report.photo_url, report.photo_thumb_url]);

  useEffect(() => {
    if (focused) cardRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [focused]);

  return (
    <article ref={cardRef} className={clsx("moderation-card", focused && "is-focused")} style={{ animationDelay: `${index * 40}ms` }}>
      <div className="moderation-main">
        <button
          className={clsx("moderation-photo", shouldCoverPhoto && "is-covered")}
          onClick={() => {
            if (shouldCoverPhoto) {
              setPhotoRevealed(true);
              return;
            }
            onViewPhoto(photoUrl);
          }}
          aria-label={shouldCoverPhoto ? "Reveal NSFW photo to review" : "View full photo"}
        >
          <img
            src={photoUrl}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => {
              if (!thumbFailed && report.photo_thumb_url) {
                setThumbFailed(true);
                return;
              }
              if (useFallbackPhoto) {
                setFallbackPhotoFailed(true);
                return;
              }
              setUseFallbackPhoto(true);
            }}
          />
          {isFallbackPhoto ? <span>Fallback</span> : shouldCoverPhoto && <span>Reveal</span>}
        </button>
        <div>
          <h2>{report.address}</h2>
          <p>
            Ward #{report.ward_number} · {timeAgo(report.created_at)} · {report.upvote_count ?? 0} upvotes
          </p>
          <em style={{ background: `${severity.color}15`, color: severity.color }}>{severity.label}</em>
          {reason && <b>{reasonLabels[reason] ?? reason.replace(/_/g, " ")}</b>}
        </div>
      </div>
      {isCleanupPending && (
        <>
          <p className="cleanup-pending-box">
            <Camera size={13} /> Cleanup proof submitted — citizen claims this spot has been cleaned.
            Approve to mark as resolved and remove from map. Reject to keep active.
          </p>
          <div className="compare-grid">
            <figure>
              <button type="button" onClick={() => onViewPhoto(originalProofUrl)} aria-label="View original photo">
                <img src={originalProofUrl} alt="" referrerPolicy="no-referrer" loading="lazy" />
              </button>
              <figcaption>Original</figcaption>
            </figure>
            <figure>
              <button type="button" onClick={() => onViewPhoto(proofUrl)} aria-label="View cleanup proof photo">
                <img src={proofUrl} alt="" referrerPolicy="no-referrer" loading="lazy" />
              </button>
              <figcaption>Cleanup proof</figcaption>
            </figure>
          </div>
        </>
      )}
      {duplicate && (
        <div className="duplicate-box">
          <p>Possible Duplicate — Compare with existing report before approving.</p>
          {duplicateOriginal ? (
            <p>
              <strong>Existing:</strong> {duplicateOriginal.address} · Ward #{duplicateOriginal.ward_number}
              {duplicateOriginal.photo_url ? (
                <>
                  {" · "}
                  <button type="button" onClick={() => onViewPhoto(duplicateOriginal.photo_url ?? "")}>
                    View existing photo
                  </button>
                </>
              ) : (
                " · No photo"
              )}
            </p>
          ) : (
            <p>
              <strong>Existing:</strong> not loaded in this queue page
            </p>
          )}
          {duplicateOriginal && currentTab === "flagged" && (onSwapDuplicate || onRejectBoth) && (
            <div className="duplicate-actions">
              {onSwapDuplicate && (
                <button type="button" onClick={onSwapDuplicate} disabled={busy}>
                  Keep this, reject existing
                </button>
              )}
              {onRejectBoth && (
                <button type="button" onClick={onRejectBoth} disabled={busy} className="reject">
                  Reject both
                </button>
              )}
            </div>
          )}
        </div>
      )}
      <button className="details-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        Moderation details
        <ExternalLink size={13} />
      </button>
      {expanded && (
        <div className="moderation-details">
          {metadata.text_check?.flags?.length ? (
            <p>
              <strong>Text:</strong> {metadata.text_check.severity} — {metadata.text_check.flags.join(", ")}
            </p>
          ) : null}
          {metadata.vision_safesearch && (
            <p>
              <strong>Vision:</strong> Adult: {metadata.vision_safesearch.adult}, Violence: {metadata.vision_safesearch.violence}, Racy:{" "}
              {metadata.vision_safesearch.racy}
            </p>
          )}
          <p>
            <strong>Location:</strong> {mapLat.toFixed(5)}, {mapLng.toFixed(5)}
            {gpsAccuracy != null ? ` ±${Math.round(gpsAccuracy)}m` : ""}
            {locationSource ? ` (${locationSource})` : ""}{" "}
            <a href={`https://www.google.com/maps?q=${mapLat.toFixed(5)},${mapLng.toFixed(5)}`} target="_blank" rel="noreferrer">
              Open in Google Maps
              <span className="sr-only"> (opens in a new tab)</span>
            </a>{" "}
            {locationSource === "ward_center" && <b className="conn-badge">ward center</b>}
          </p>
          {report.reporter_name && (
            <p>
              <strong>Reporter:</strong> {report.reporter_name}
            </p>
          )}
          {report.notes && (
            <p>
              <strong>Notes:</strong> {report.notes}
            </p>
          )}
          {moderatedAge && (
            <p>
              <strong>Moderated:</strong> {moderatedAge} after submission
            </p>
          )}
        </div>
      )}
      <div className="moderation-actions">
        {rejectOpen ? (
          <div className="reject-popover">
            <select aria-label="Rejection reason" autoFocus value={preset} onChange={(event) => setPreset(event.target.value)}>
              {REJECT_PRESETS.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
            <textarea
              aria-label="Rejection note"
              placeholder="Optional note"
              rows={2}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" onClick={() => onConfirmReject(composeReason(preset, note))}>
                Confirm reject
              </button>
              <button type="button" className="undo-button" onClick={onCloseReject}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <>
            {currentTab !== "approved" && (
              <button onClick={onApprove} disabled={busy}>
                {busy ? <LoaderCircle className="spin" size={13} /> : <CircleCheck size={13} />}
                {currentTab === "rejected" ? "Restore" : "Approve"}
              </button>
            )}
            {currentTab !== "rejected" && (
              <button onClick={onOpenReject} disabled={busy} className="reject">
                {busy ? <LoaderCircle className="spin" size={13} /> : <CircleX size={13} />}
                Reject
              </button>
            )}
          </>
        )}
      </div>
    </article>
  );
}
