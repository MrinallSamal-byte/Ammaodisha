import { createClient } from "https://esm.sh/@supabase/supabase-js@2.87.1";

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const adminKey = Deno.env.get("ADMIN_KEY") ?? "";
const supabase = createClient(supabaseUrl, serviceRoleKey);
const MODERATION_STATUSES = new Set(["flagged", "approved", "rejected"]);

// Loopback origins are only trusted when the function runs against a local
// Supabase stack; deployed projects must opt in via ADMIN_ALLOWED_ORIGINS.
const isLocalRuntime = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(supabaseUrl);
const DEFAULT_ALLOWED_ORIGINS = [
  "https://ammaodisha.me",
  "https://www.ammaodisha.me",
  "https://ammaodisha.vercel.app",
  ...(isLocalRuntime ? ["http://localhost:5173", "http://127.0.0.1:5173", "http://127.0.0.1:4173"] : [])
];
const allowedOrigins = new Set(
  (Deno.env.get("ADMIN_ALLOWED_ORIGINS") ?? DEFAULT_ALLOWED_ORIGINS.join(","))
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
);
const baseCorsHeaders = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-admin-key",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Vary": "Origin"
};
const deniedCorsHeaders = {
  ...baseCorsHeaders,
  "Access-Control-Allow-Origin": "null"
};

Deno.serve(async (request) => {
  const origin = (request.headers.get("Origin") ?? "").trim();
  if (origin && !allowedOrigins.has(origin)) {
    return json({ error: "Origin not allowed" }, 403, deniedCorsHeaders);
  }

  const corsHeaders = getCorsHeaders(origin);
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const url = new URL(request.url);
  const action = url.searchParams.get("action") ?? "stats";

  // Public orphan-photo cleanup (no admin key): the client uploaded the
  // object but the submit then failed. Deletion is allowed only for a
  // well-formed reports/ path that NO report row references and that is
  // older than two minutes (a just-committed submit referencing it wins
  // the race safely). verify_jwt is false for this function, so the anon
  // apikey is validated here against the injected SUPABASE_ANON_KEY; the
  // path's random UUID is the capability.
  if (action === "delete_photo") {
    // Accept either key flavour the platform injects (legacy anon JWT or
    // publishable key); clients may send either as apikey/Authorization.
    const acceptedKeys = [
      Deno.env.get("SUPABASE_ANON_KEY") ?? "",
      Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? ""
    ].filter(Boolean);
    const providedKeys = [
      request.headers.get("apikey") ?? "",
      (request.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "")
    ].filter(Boolean);
    const authorized = acceptedKeys.length > 0 &&
      providedKeys.some((provided) => acceptedKeys.some((accepted) => constantTimeEquals(provided, accepted)));
    if (!authorized) {
      return json({ error: "Unauthorized" }, 401, corsHeaders);
    }
    try {
      const body = await readJsonBody(request);
      return json(await deleteOrphanPhoto(body.url), 200, corsHeaders);
    } catch (error) {
      console.error("[admin-moderation] action=delete_photo failed:", error);
      return json({ deleted: false }, 500, corsHeaders);
    }
  }

  const providedKey = request.headers.get("x-admin-key");
  if (!adminKey || !providedKey || !constantTimeEquals(providedKey, adminKey)) {
    return json({ error: "Unauthorized" }, 401, corsHeaders);
  }

  try {
    if (action === "stats") return json(await stats(), 200, corsHeaders);
    if (action === "queue") {
      const queueBody = request.method === "POST" ? await readJsonBody(request) : {};
      const limit = clampLimit(queueBody.limit);
      const pageOffset = clampOffset(queueBody.offset);
      return json(await queue(url.searchParams.get("status") ?? "flagged", limit, pageOffset), 200, corsHeaders);
    }

    const body = request.method === "POST" ? await readJsonBody(request) : {};
    if (action === "moderate") {
      const rejectionReason = typeof body.rejection_reason === "string" && body.rejection_reason.trim()
        ? body.rejection_reason.trim()
        : undefined;
      const expectedStatus = typeof body.expectedStatus === "string" ? body.expectedStatus : undefined;
      return json(await moderate(body.reportId, body.decision, rejectionReason, expectedStatus), 200, corsHeaders);
    }
    if (action === "bulk") {
      const expectedStatus = typeof body.expectedStatus === "string" ? body.expectedStatus : undefined;
      return json(await bulk(body.reportIds ?? [], body.decision, expectedStatus), 200, corsHeaders);
    }
    if (action === "swap_duplicate") return json(await swapDuplicate(body.reportId, body.existingId), 200, corsHeaders);
    if (action === "reject_both") return json(await rejectBoth(body.reportId, body.existingId), 200, corsHeaders);

    return json({ error: "Unknown action" }, 404, corsHeaders);
  } catch (error) {
    // Keep the response generic; the detail goes to the function logs only.
    console.error(`[admin-moderation] action=${action} failed:`, error);
    return json({ error: "Request failed. Try again." }, 500, corsHeaders);
  }
});

async function stats() {
  const { count: total, error: totalError } = await supabase.from("garbage_reports").select("id", { count: "exact", head: true });
  if (totalError) throw totalError;

  const { count: flagged, error: flaggedError } = await supabase
    .from("garbage_reports")
    .select("id", { count: "exact", head: true })
    .eq("moderation_status", "flagged");
  if (flaggedError) throw flaggedError;

  const { count: rejected, error: rejectedError } = await supabase
    .from("garbage_reports")
    .select("id", { count: "exact", head: true })
    .eq("moderation_status", "rejected");
  if (rejectedError) throw rejectedError;

  const { count: approved, error: approvedError } = await supabase
    .from("garbage_reports")
    .select("id", { count: "exact", head: true })
    .eq("moderation_status", "approved");
  if (approvedError) throw approvedError;

  return { total: total ?? 0, flagged: flagged ?? 0, rejected: rejected ?? 0, approved: approved ?? 0 };
}

async function queue(status: string, limit = 50, pageOffset = 0) {
  assertModerationStatus(status);
  // Preferred: single-statement RPC snapshot (rows + hasMore + version are
  // mutually consistent). Falls back to the two-query path on older schemas.
  const { data: rpcData, error: rpcError } = await supabase.rpc("admin_queue_page", {
    p_status: status,
    p_limit: limit,
    p_offset: pageOffset
  });
  if (!rpcError && rpcData && typeof rpcData === "object" && "reports" in (rpcData as Record<string, unknown>)) {
    return rpcData;
  }
  const { data, error } = await supabase
    .from("garbage_reports")
    .select("*")
    .eq("moderation_status", status)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(pageOffset, pageOffset + limit);
  if (error) throw error;
  const rows = data ?? [];
  // Membership fingerprint so offset-paginated clients can detect a
  // concurrent insert/delete/moderation flip between page fetches (which
  // would otherwise drop or skip a row) and abort the assembly.
  const { data: versionRows, error: versionError } = await supabase
    .from("garbage_reports")
    .select("id, created_at")
    .eq("moderation_status", status)
    .order("id", { ascending: true });
  if (versionError) throw versionError;
  let hash = 0;
  let maxCreated = "";
  for (const row of versionRows ?? []) {
    const id = String(row.id);
    for (let index = 0; index < id.length; index += 1) {
      hash = (hash * 31 + id.charCodeAt(index)) | 0;
    }
    const createdAt = String(row.created_at ?? "");
    if (createdAt > maxCreated) maxCreated = createdAt;
  }
  const queueVersion = `${(versionRows ?? []).length}:${hash}:${maxCreated}`;
  // Fetch one extra row so hasMore is known without a second round trip.
  return { reports: rows.slice(0, limit), hasMore: rows.length > limit, queueVersion };
}

async function fetchModerationMetadata(reportIds: string[]) {
  const metadataById = new Map<string, Record<string, unknown>>();
  if (!reportIds.length) return metadataById;
  const { data, error } = await supabase
    .from("garbage_reports")
    .select("id, moderation_metadata")
    .in("id", reportIds);
  if (error) throw error;
  (data ?? []).forEach((row: { id: string; moderation_metadata?: Record<string, unknown> | null }) => {
    metadataById.set(row.id, row.moderation_metadata ?? {});
  });
  return metadataById;
}

function mergeModerationMetadata(existing: Record<string, unknown> | undefined, decisionSource: string, rejectionReason?: string) {
  const merged: Record<string, unknown> = {
    ...(existing ?? {}),
    moderated_at: new Date().toISOString(),
    decision_source: decisionSource
  };
  if (rejectionReason !== undefined && rejectionReason !== "") merged.rejection_reason = rejectionReason;
  return merged;
}

/**
 * Builds the update for one moderation decision, applying cleanup-proof rules
 * uniformly so single and bulk actions cannot drift apart.
 */
function buildModerationUpdate(
  existing: Record<string, unknown> | undefined,
  decision: "flagged" | "approved" | "rejected",
  source: "admin" | "admin_bulk",
  now: string,
  rejectionReason?: string
) {
  const metadata = mergeModerationMetadata(existing, source, rejectionReason);
  const fields: Record<string, unknown> = {
    moderation_status: decision,
    moderation_metadata: metadata
  };

  if (metadata.cleanup_pending === true && (decision === "approved" || decision === "rejected")) {
    metadata.cleanup_pending = false;
    if (decision === "approved") {
      fields.status = "resolved";
      fields.resolved_at = now;
      metadata.cleanup_approved_at = now;
    } else {
      // Rejecting the proof must not reject the underlying report: restore it
      // to the public map and record why the cleanup claim was refused.
      fields.moderation_status = "approved";
      metadata.cleanup_rejected_at = now;
    }
  }

  return fields;
}

async function moderate(reportId: string, decision: string, rejectionReason?: string, expectedStatus?: string) {
  assertModerationStatus(decision);
  if (expectedStatus !== undefined) assertModerationStatus(expectedStatus);

  const existingMetadata = await fetchModerationMetadata([reportId]);
  let updateQuery = supabase
    .from("garbage_reports")
    .update(buildModerationUpdate(existingMetadata.get(reportId), decision, "admin", new Date().toISOString(), rejectionReason))
    .eq("id", reportId)
    .select("id");
  if (expectedStatus !== undefined) updateQuery = updateQuery.eq("moderation_status", expectedStatus);
  const { data, error } = await updateQuery;
  if (error) throw error;
  if (!data?.length) return { success: false, conflict: true };
  return { success: true };
}

async function bulk(reportIds: string[], decision: string, expectedStatus?: string) {
  assertModerationStatus(decision);
  if (expectedStatus !== undefined) assertModerationStatus(expectedStatus);

  // Update rows individually so each report keeps its existing audit trail.
  const existingMetadata = await fetchModerationMetadata(reportIds);
  const now = new Date().toISOString();
  const results = await Promise.all(
    [...existingMetadata.keys()].map((reportId) => {
      let updateQuery = supabase
        .from("garbage_reports")
        .update(buildModerationUpdate(existingMetadata.get(reportId), decision, "admin_bulk", now))
        .eq("id", reportId)
        .select("id");
      if (expectedStatus !== undefined) updateQuery = updateQuery.eq("moderation_status", expectedStatus);
      return updateQuery;
    })
  );
  const firstError = results.find((result) => result.error)?.error;
  if (firstError) throw firstError;
  const conflicts = results
    .map((result, index) => (result.data?.length ? null : [...existingMetadata.keys()][index]))
    .filter((id): id is string => id !== null);
  return { success: conflicts.length === 0, conflicts };
}

async function swapDuplicate(reportId: string, existingId: string) {
  await moderate(reportId, "approved");
  await moderate(existingId, "rejected");
  return { success: true };
}

async function rejectBoth(reportId: string, existingId: string) {
  await bulk([reportId, existingId], "rejected");
  return { success: true };
}

async function deleteOrphanPhoto(url: unknown) {
  if (typeof url !== "string") return { deleted: false };
  const marker = "/garbage-photos/";
  const at = url.indexOf(marker);
  if (at < 0) return { deleted: false };
  let path = "";
  try {
    path = decodeURIComponent(url.slice(at + marker.length).split("?")[0]);
  } catch {
    return { deleted: false };
  }
  const objectId = /^reports\/(?:thumbs\/)?([0-9a-f-]{36})\.[a-z0-9]+$/i.exec(path)?.[1];
  if (!objectId) return { deleted: false };
  const thumbPath = path.startsWith("reports/") && !path.startsWith("reports/thumbs/")
    ? path.replace("reports/", "reports/thumbs/")
    : path;
  // Never delete an object any report row still references. Match on the object
  // id, never on the caller's URL: another host, a query string or percent
  // encoding would miss an exact comparison yet resolve to the same stored file.
  const urlColumns = ["photo_url", "photo_thumb_url", "resolved_photo_url", "resolved_photo_thumb_url"] as const;
  const refChecks = await Promise.all(
    urlColumns.map((column) =>
      supabase.from("garbage_reports").select("id").like(column, `%${objectId}%`).limit(1)
    )
  );
  if (refChecks.some((result) => result.error)) throw refChecks.find((result) => result.error)?.error;
  if (refChecks.some((result) => (result.data ?? []).length > 0)) return { deleted: false, referenced: true };
  // Age guard: a just-uploaded object may belong to a submit that is about
  // to commit (and only then become referenced).
  const dir = path.slice(0, path.lastIndexOf("/"));
  const base = path.slice(path.lastIndexOf("/") + 1);
  const { data: listing, error: listError } = await supabase.storage.from("garbage-photos").list(dir, { search: base });
  const meta = (listing ?? []).find((entry) => entry.name === base);
  const createdAt = meta?.created_at ? Date.parse(meta.created_at) : NaN;
  // Fail closed: only delete when the object's age is PROVEN ≥ 2 minutes.
  if (listError || !meta || !Number.isFinite(createdAt) || Date.now() - createdAt < 120_000) {
    return { deleted: false, tooFresh: true };
  }
  const targets = thumbPath === path ? [path] : [path, thumbPath];
  const { error } = await supabase.storage.from("garbage-photos").remove(targets);
  if (error) throw error;
  return { deleted: true };
}

function json(body: unknown, status = 200, corsHeaders: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
}

async function readJsonBody(request: Request): Promise<Record<string, any>> {
  try {
    const parsed = await request.json();
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function clampLimit(value: unknown) {
  const parsed = Math.floor(Number(value));
  if (!Number.isFinite(parsed)) return 50;
  return Math.min(Math.max(parsed, 1), 200);
}

function clampOffset(value: unknown) {
  const parsed = Math.floor(Number(value));
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return parsed;
}

function getCorsHeaders(origin: string) {
  if (!origin) return { ...baseCorsHeaders };
  return {
    ...baseCorsHeaders,
    "Access-Control-Allow-Origin": origin
  };
}

function constantTimeEquals(left: string, right: string) {
  if (!left || !right) return false;
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    diff |= left.charCodeAt(index % left.length) ^ right.charCodeAt(index % right.length);
  }
  return diff === 0;
}

function assertModerationStatus(value: string): asserts value is "flagged" | "approved" | "rejected" {
  if (!MODERATION_STATUSES.has(value)) {
    throw new Error("Invalid moderation status");
  }
}
