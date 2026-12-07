import type { CivicData } from "../types/domain";
import { deviceGet, deviceSet } from "./device-store";

const SNAPSHOT_KEY = "civic-snapshot";

export interface CivicSnapshot {
  data: CivicData;
  savedAt: string;
}

/** Keeps the last successfully loaded public data for offline / outage starts. */
export function saveSnapshot(data: CivicData, savedAt = new Date().toISOString()) {
  return deviceSet(SNAPSHOT_KEY, { data, savedAt } satisfies CivicSnapshot);
}

export async function loadSnapshot(): Promise<CivicSnapshot | null> {
  const snapshot = await deviceGet<CivicSnapshot>(SNAPSHOT_KEY);
  return snapshot?.data?.wards?.length && Array.isArray(snapshot.data.reports) ? snapshot : null;
}
