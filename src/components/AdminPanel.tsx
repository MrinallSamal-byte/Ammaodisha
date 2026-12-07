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

function parseQueuePayload(payload: { reports: GarbageReport[]; hasMore: boolean }): {
  reports: GarbageReport[];
  hasMore: boolean;
} {
  return { reports: payload.reports ?? [], hasMore: Boolean(payload.hasMore) };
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
      }
      try {
        const [page, nextStats] = await Promise.all([fetchQueuePage(key, 0, status), backend.adminStats(key)]);
        if (activeTabRef.current === status) {
          if (options.silent && page.hasMore) {
            // Realtime/poll refresh only reconciles page 0; deeper pages stay loaded.
            setList((current) => {
              const freshIds = new Set(page.reports.map((report) => report.id));
              return [...page.reports, ...current.filter((report) => !freshIds.has(report.id))];
            });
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
    setLoadingMore(true);
    setActionError("");
    try {
      const page = await fetchQueuePage(adminKey, offset, activeTab);
      setList((current) => {
        const knownIds = new Set(current.map((report) => report.id));
        return [...current, ...page.reports.filter((report) => !knownIds.has(report.id))];
      });
      setHasMore(page.hasMore);
      setOffset((current) => current + page.reports.length);
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : "Failed to load more reports.");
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
    } catch {
      removeSessionValue(SESSION_KEY);
      setLoginError("That admin key did not work. Check the key and try again.");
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
      // Key is stale — remove it and show the login form.
      removeSessionValue(SESSION_KEY);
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
        await backend.moderateReport(adminKey, report.id, "approved");
        setList((current) => current.filter((item) => item.id !== report.id));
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
      await backend.moderateReport(adminKey, report.id, "rejected", reason ? { rejectionReason: reason } : undefined);
      setRejectPopoverId(null);
      // Rejecting a cleanup proof keeps the report itself approved and discards
      // the pending-cleanup state server-side, so there is nothing to undo.
      const isCleanupProof = report.moderation_metadata?.cleanup_pending === true;
      setUndoEntry(isCleanupProof ? null : { report, index: index < 0 ? 0 : index, tab: activeTab });
      setList((current) => current.filter((item) => item.id !== report.id));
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
      await backend.moderateReport(adminKey, entry.report.id, entry.tab);
      if (entry.tab === activeTabRef.current) {
        setList((current) => {
          const next = current.filter((item) => item.id !== entry.report.id);
          next.splice(Math.min(entry.index, next.length), 0, entry.report);
          return next;
        });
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
    if (!window.confirm(`Approve all ${ids.length} flagged reports?`)) return;
    setBulkBusy(true);
    setActionError("");
    try {
      await backend.bulkModerate(adminKey, ids, "approved");
      setList([]);
      setFocusIndex(-1);
      adjustStats({ flagged: -ids.length, approved: ids.length });
      refreshStatsSilently(adminKey);
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : "Bulk approve failed. Please try again.");
    } finally {
      setBulkBusy(false);
    }
  };

  const queue = list;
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
      const tag = event.target instanceof HTMLElement ? event.target.tagName.toUpperCase() : "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (event.key === "Escape") {
        if (rejectPopoverId) setRejectPopoverId(null);
        else setPhoto(null);
        return;
      }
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
      const report = queue[focusIndex];
      if (!report) return;
      if (event.key === "a") void approveReport(report);
      else setRejectPopoverId(report.id);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isLoggedIn, queue, focusIndex, rejectPopoverId, photo, approveReport]);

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
          {loginError && <p className="warning-text">{loginError}</p>}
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
          <img src="/logo.png" alt="Moderator" style={{ height: "30px", width: "auto" }} />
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
              Approve All {queue.length} Flagged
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
                index={index}
                currentTab={activeTab}
                focused={index === focusIndex}
                busy={busyId === report.id || bulkBusy}
                rejectOpen={rejectPopoverId === report.id}
                onApprove={() => void approveReport(report)}
                onOpenReject={() => setRejectPopoverId(report.id)}
                onCloseReject={() => setRejectPopoverId(null)}
                onConfirmReject={(reason) => void confirmReject(report, reason)}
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
        <button className="scroll-top" onClick={() => listRef.current?.scrollTo({ top: 0, behavior: "smooth" })} aria-label="Scroll to top">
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
  index,
  currentTab,
  focused,
  busy,
  rejectOpen,
  onApprove,
  onOpenReject,
  onCloseReject,
  onConfirmReject,
  onViewPhoto
}: {
  report: GarbageReport;
  index: number;
  currentTab: ModerationStatus;
  focused: boolean;
  busy: boolean;
  rejectOpen: boolean;
  onApprove: () => void;
  onOpenReject: () => void;
  onCloseReject: () => void;
  onConfirmReject: (reason: string) => void;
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
  const duplicate = reason === "potential_duplicate" && report._duplicate_original;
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
      {duplicate && <p className="duplicate-box">Possible Duplicate — Compare with existing report before approving.</p>}
      <button className="details-toggle" onClick={() => setExpanded(!expanded)}>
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
            <select aria-label="Rejection reason" value={preset} onChange={(event) => setPreset(event.target.value)}>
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
