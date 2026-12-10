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
  const data = snapshot?.data;
  // A legacy/corrupt snapshot missing shape-critical fields must fall
  // through to the error screen, not crash PublicApp/MapView on read.
  const valid =
    !!data &&
    Array.isArray(data.wards) &&
    data.wards.length > 0 &&
    Array.isArray(data.reports) &&
    Array.isArray(data.representatives) &&
    Array.isArray(data.wardBoundaries?.features) &&
    Array.isArray(data.cityBoundary?.features);
  return valid && snapshot ? snapshot : null;
}
