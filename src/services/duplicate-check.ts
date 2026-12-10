import type { GarbageReport } from "../types/domain";
import { distanceKm } from "./geo";

export type NearbyCandidate = Pick<
  GarbageReport,
  "id" | "latitude" | "longitude" | "status" | "moderation_status" | "ward_number" | "location_source"
>;

export interface NearbyMatch {
  report: NearbyCandidate;
  /** Metres from the given point for exact-coordinate reports; -1 for ward-level matches. */
  distanceMeters: number;
  /** True when the match is ward-level (public coords masked to the ward centre). */
  wardLevel: boolean;
}

const DEFAULT_RADIUS_METERS = 100;

/**
 * Active (non-resolved) reports that may duplicate a new report at the given
 * point, closest first.
 *
 * Reports whose public coordinates are masked to their ward centre
 * (`location_source === "ward_center"`, every GPS report in Supabase mode)
 * cannot be distance-matched honestly: a metre check against the centre
 * misses real duplicates and false-alarms near centres. Those match at ward
 * level instead — same ward as `userWardNumber` — with `wardLevel: true` and
 * `distanceMeters: -1`. Exact-coordinate reports keep the radius rule.
 */
export function findNearbyReports(
  reports: NearbyCandidate[],
  lat: number,
  lng: number,
  radiusMeters = DEFAULT_RADIUS_METERS,
  userWardNumber?: number | null
): NearbyMatch[] {
  const origin = { latitude: lat, longitude: lng };
  const matches: NearbyMatch[] = [];
  for (const report of reports) {
    if (report.status === "resolved") continue;
    if (report.moderation_status && report.moderation_status !== "approved") continue;
    if (report.location_source === "ward_center") {
      if (userWardNumber != null && report.ward_number === userWardNumber) {
        matches.push({ report, distanceMeters: -1, wardLevel: true });
      }
      continue;
    }
    const distanceMeters = distanceKm(origin, report) * 1000;
    if (distanceMeters <= radiusMeters) {
      matches.push({ report, distanceMeters, wardLevel: false });
    }
  }
  return matches.sort((a, b) => {
    if (a.wardLevel !== b.wardLevel) return a.wardLevel ? 1 : -1;
    return a.distanceMeters - b.distanceMeters;
  });
}
