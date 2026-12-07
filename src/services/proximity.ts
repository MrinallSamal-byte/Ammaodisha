import type { GarbageReport } from "../types/domain";
import { distanceKm } from "./geo";

export const CLEANUP_RADIUS_METERS = 500;

/**
 * Public reports are privacy-masked to their ward centre, so their coordinates
 * only locate the actual spot when the report still carries its GPS source.
 */
export function hasExactLocation(report: Pick<GarbageReport, "location_source">) {
  return report.location_source === "gps";
}

export interface CleanupProximity {
  ok: boolean;
  basis: "distance" | "ward";
  distanceMeters: number;
}

/** Whether someone at `position` can plausibly be standing at the reported spot. */
export function checkCleanupProximity(
  report: Pick<GarbageReport, "latitude" | "longitude" | "ward_number" | "location_source">,
  position: { latitude: number; longitude: number },
  positionWardNumber: number | null
): CleanupProximity {
  const distanceMeters = distanceKm(position, report) * 1000;
  if (distanceMeters <= CLEANUP_RADIUS_METERS) return { ok: true, basis: "distance", distanceMeters };
  if (hasExactLocation(report)) return { ok: false, basis: "distance", distanceMeters };
  // A masked point can be more than 500 m from the spot, so use the ward instead.
  return { ok: positionWardNumber === report.ward_number, basis: "ward", distanceMeters };
}
