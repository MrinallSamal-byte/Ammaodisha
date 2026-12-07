import { describe, expect, it } from "vitest";
import { checkCleanupProximity } from "../../src/services/proximity";
import { generateBMCComplaint } from "../../src/services/share";

const masked = { latitude: 20.25, longitude: 85.75, ward_number: 5, location_source: "ward_center" as const };
const farAway = { latitude: 20.262, longitude: 85.75 }; // about 1.3 km north

describe("checkCleanupProximity", () => {
  it("accepts anyone in the ward when only the ward centre is known", () => {
    expect(checkCleanupProximity(masked, farAway, 5)).toMatchObject({ ok: true, basis: "ward" });
    expect(checkCleanupProximity(masked, farAway, 6).ok).toBe(false);
    expect(checkCleanupProximity(masked, farAway, null).ok).toBe(false);
  });

  it("keeps the 500 m rule when the exact spot is known", () => {
    const exact = { ...masked, location_source: "gps" as const };
    expect(checkCleanupProximity(exact, farAway, 5).ok).toBe(false);
    expect(checkCleanupProximity(exact, { latitude: 20.251, longitude: 85.75 }, null).ok).toBe(true);
  });
});

describe("generateBMCComplaint without an exact spot", () => {
  it("sends no GPS line rather than the ward centre", () => {
    const message = generateBMCComplaint({
      address: "Near market",
      wardName: "Unit 4",
      wardNumber: 4,
      severity: "large",
      category: "mixed"
    });
    expect(message).not.toContain("GPS:");
    expect(message).toContain("Location: Near market");
  });
});
