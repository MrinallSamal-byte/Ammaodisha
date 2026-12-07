import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const result = vi.hoisted(() => ({ current: { data: null as unknown, error: null as unknown } }));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => {
      const query = {
        select: () => query,
        order: () => query,
        limit: () => query,
        eq: () => query,
        maybeSingle: () => query,
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(result.current).then(resolve)
      };
      return query;
    }
  })
}));

describe("Supabase outage", () => {
  beforeAll(() => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.invalid");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "test-key");
    vi.resetModules();
  });

  afterAll(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("fails loudly instead of serving demo reports as real ones", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    result.current = { data: null, error: { code: "42501", message: "permission denied for view public_garbage_reports" } };
    const { backend } = await import("../../src/services/backend");

    await expect(backend.fetchReports()).rejects.toThrow(/Could not load reports/);
    await expect(backend.fetchReportById("abc")).rejects.toThrow(/Could not load the report/);
    expect(fetchSpy).not.toHaveBeenCalledWith("/reports.json", expect.anything());
  });
});
