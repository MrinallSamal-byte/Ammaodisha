import { expect, test, type Page } from "@playwright/test";
import { pinEnglish } from "../helpers/lang";

async function expectReportSheetOpen(page: Page) {
  await expect.poll(async () => {
    const closeVisible = await page.getByRole("button", { name: /Close report detail/i }).isVisible().catch(() => false);
    const backVisible = await page.getByRole("button", { name: /Back to map/i }).isVisible().catch(() => false);
    return closeVisible || backVisible;
  }).toBe(true);
}

async function getRuntimeReportPath(page: Page) {
  await page.goto("/");
  // Short timeout: after a deep-link visit the intro is session-suppressed,
  // so this button may legitimately be absent — don't burn the test budget.
  await page.getByRole("button", { name: /Start using map/i }).click({ timeout: 3_000 }).catch(() => undefined);
  await page.getByRole("button", { name: /^List$/i }).click();
  await page.locator(".report-item").first().click();
  await expectReportSheetOpen(page);
  const path = new URL(page.url()).pathname;
  expect(path).toMatch(/^\/report\//);
  return path;
}

test("public map shell loads", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: /About Amma Odisha/i })).toBeVisible();
  // Report Garbage is exposed directly on mobile and as a QR handoff on desktop.
  const reportCtaVisible = await page
    .getByRole("button", { name: /^Report garbage — report a garbage dump$/i })
    .isVisible()
    .catch(() => false);
  const desktopQrCtaVisible = await page
    .getByRole("button", { name: /Scan QR to report/i })
    .isVisible()
    .catch(() => false);
  expect(reportCtaVisible || desktopQrCtaVisible).toBe(true);
  await expect(page.getByRole("dialog", { name: /Amma Odisha intro/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /Open Amma Odisha insights/i })).toBeVisible();
  await expect(page.getByLabel("Map cluster guidance")).toContainText("Grouped reports");
  await expect(page.getByLabel("Visible map report statistics")).toBeVisible();
  await expect(page.getByLabel("Map severity legend")).toContainText("Critical");
});

test("dismissing the intro does not stack the report coach on top of it", async ({ page }) => {
  await pinEnglish(page);
  await page.goto("/");
  await page.getByRole("button", { name: /Start using map/i }).click();
  await expect(page.getByLabel("Map cluster guidance")).toBeVisible();
  await expect(page.getByText(/Use the bottom button to add a garbage spot/i)).toHaveCount(0);
});

test("filter sheet does not duplicate the dock severity/status controls", async ({ page }) => {
  await pinEnglish(page);
  await page.goto("/");
  await page.getByRole("button", { name: /Start using map/i }).click().catch(() => undefined);
  // Severity/status have one home: the quick-filter dock on the map.
  await expect(page.getByLabel("Filter by severity")).toBeVisible();
  await expect(page.getByLabel("Filter by status")).toBeVisible();
  await page.getByRole("button", { name: /Open search and filters/i }).click();
  const filterDialog = page.getByRole("dialog", { name: /Search and filter reports/i });
  await expect(filterDialog.getByLabel("Filter by severity")).toHaveCount(0);
  await expect(filterDialog.getByLabel("Filter by status")).toHaveCount(0);
  // Filters apply live; the sheet's closing button is Done, not Apply.
  await expect(filterDialog.getByRole("button", { name: /^Done$/i })).toBeVisible();
  await expect(filterDialog.getByRole("button", { name: /^Apply$/i })).toHaveCount(0);
});

test("list mode exposes the issue feed", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Start using map/i }).click().catch(() => undefined);
  await page.getByRole("button", { name: /^List$/i }).click();
  await expect(page.locator(".report-item").first()).toBeVisible();
});

test("map-first controls filter reports directly", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Start using map/i }).click().catch(() => undefined);

  await expect(page.getByLabel("Filter by severity")).toBeVisible();
  await expect(page.getByLabel("Filter by status")).toBeVisible();
  await page.getByLabel("Filter by severity").selectOption("massive");
  await page.getByLabel("Filter by status").selectOption("resolved");
  await expect(page.getByRole("button", { name: /Open search and filters/i })).toContainText("2");
  await expect(page.getByLabel("Visible map report statistics")).toBeVisible();
  await page.getByRole("button", { name: /Open search and filters/i }).click();
  const filterDialog = page.getByRole("dialog", { name: /Search and filter reports/i });
  await expect(filterDialog.getByLabel("Active report filters")).toContainText("Severity: Critical");
  await expect(filterDialog.getByLabel("Active report filters")).toContainText("Status: Cleaned");
});

test("resolved-only map results guide users to list view", async ({ page }) => {
  await pinEnglish(page);
  await page.goto("/");
  await page.getByRole("button", { name: /Start using map/i }).click().catch(() => undefined);
  await page.getByLabel("Filter by status").selectOption("resolved");
  // Guidance is either the empty-state copy or (when the basemap CDN is
  // unreachable) the map error pill — both offer the same Open list action.
  await expect(page.getByText(/Only cleaned reports match/i).or(page.getByText(/Map failed to load/i))).toBeVisible();
  await page.getByRole("button", { name: /Open list/i }).click();
  await expect(page.locator(".report-item").first()).toBeVisible();
  await expect(page.locator(".report-item").first().locator(".status-chip")).toContainText("Cleaned");
});

test("insights priority queue opens urgent reports", async ({ page }) => {
  await pinEnglish(page);
  await page.goto("/");
  await page.getByRole("button", { name: /Start using map/i }).click().catch(() => undefined);
  await page.getByRole("button", { name: /Open Amma Odisha insights/i }).click();
  await expect(page.getByRole("dialog", { name: /Amma Odisha insights/i })).toContainText("Priority Queue");
  await page.locator(".priority-report-row").first().click();
  await expectReportSheetOpen(page);
});

test("report form opens as a mobile-first sheet", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: /Start using map/i }).click().catch(() => undefined);
  await page.getByRole("button", { name: /Report a garbage dump/i }).first().click();
  await expect(page.getByRole("heading", { name: /^Report Garbage$/i })).toBeVisible();
  await expect(page.getByText(/Step 1 of 3/i)).toBeVisible();
  await expect(page.getByPlaceholder(/Neighbourhood, market, colony/i)).toBeVisible();
  await expect(page.getByText("Take a Photo", { exact: true })).not.toBeVisible();
  await expect(page.getByPlaceholder(/Near Unit 4 market/i)).not.toBeVisible();
});

test("mobile report controls expose search and sort", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: /Start using map/i }).click().catch(() => undefined);
  await page.getByRole("button", { name: /^List$/i }).click();
  await expect(page.locator(".list-tools").getByLabel("Search reports")).toBeVisible();
  await expect(page.locator(".list-tools").getByLabel("Sort reports")).toBeVisible();
});

test("report form requests location only after user action", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition: (success: PositionCallback) => {
          window.localStorage.setItem("geo-calls", String(Number(window.localStorage.getItem("geo-calls") || "0") + 1));
          success({
            coords: {
              accuracy: 12,
              altitude: null,
              altitudeAccuracy: null,
              heading: null,
              latitude: 20.2961,
              longitude: 85.8245,
              speed: null
            },
            timestamp: Date.now()
          } as GeolocationPosition);
        }
      }
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: /Start using map/i }).click().catch(() => undefined);
  await page.getByRole("button", { name: /Report a garbage dump/i }).first().click();
  await expect(page.getByRole("button", { name: /Use my current location/i })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.localStorage.getItem("geo-calls") || "0")).toBe("0");
  await page.getByRole("button", { name: /Use my current location/i }).click();
  await expect.poll(() => page.evaluate(() => window.localStorage.getItem("geo-calls") || "0")).toBe("1");
});

test("filtered list empty state can clear filters", async ({ page }) => {
  await pinEnglish(page);
  await page.goto("/");
  await page.getByRole("button", { name: /Start using map/i }).click().catch(() => undefined);
  await page.getByRole("button", { name: /Open search and filters/i }).click();
  const filterDialog = page.getByRole("dialog", { name: /Search and filter reports/i });
  await filterDialog.getByLabel("Search reports").fill("zzzz-no-report-here");
  await expect(filterDialog.getByLabel("Active report filters")).toContainText("Search: zzzz-no-report-here");
  await page.getByRole("button", { name: /^Done$/i }).click();
  await page.getByRole("button", { name: /^List$/i }).click();
  await expect(page.getByText(/No reports match your current filters/i)).toBeVisible();
  await page.getByRole("button", { name: /Clear filters/i }).click();
  await expect(page.locator(".report-item").first()).toBeVisible();
});

test("language choice persists across reloads", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "language", { configurable: true, value: "en-US" });
  });
  await page.goto("/");
  const toggle = page.locator(".lang-toggle-button");
  const filters = page.locator(".filter-button");
  await expect(toggle).toHaveText("ଓଡ଼ିଆ", { timeout: 30_000 });
  await expect(filters).toContainText("Filters");
  await page.getByRole("button", { name: /Start using map/i }).click();

  await toggle.click();
  await expect(toggle).toHaveText("EN");
  await expect(filters).toContainText("ଫିଲଟର");
  await expect.poll(() => page.evaluate(() => window.localStorage.getItem("ao_lang"))).toBe("or");

  await page.reload();
  await expect(toggle).toHaveText("EN", { timeout: 30_000 });
  await expect(filters).toContainText("ଫିଲଟର");

  await toggle.click();
  await expect(toggle).toHaveText("ଓଡ଼ିଆ");
  await expect.poll(() => page.evaluate(() => window.localStorage.getItem("ao_lang"))).toBe("en");
  await page.reload();
  await expect(toggle).toHaveText("ଓଡ଼ିଆ", { timeout: 30_000 });
  await expect(filters).toContainText("Filters");
});

test("report form validates fields and confirms submission", async ({ page }) => {
  test.setTimeout(60_000);
  await pinEnglish(page);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: /Start using map/i }).click().catch(() => undefined);
  await page.getByRole("button", { name: /Report a garbage dump/i }).first().click();
  await page.getByRole("button", { name: /^Next$/i }).click();
  await expect(page.locator("#report-ward-error")).toContainText(/Search for your area/i);

  await page.getByPlaceholder(/Neighbourhood, market, colony/i).fill("1");
  await page.getByRole("listbox", { name: /Matching wards/i }).getByRole("option").first().click();
  await page.getByRole("button", { name: /^Next$/i }).click();
  await expect(page.getByText(/Step 2 of 3/i)).toBeVisible();

  await page.getByRole("button", { name: /^Next$/i }).click();
  await expect(page.locator("#report-photo-error")).toContainText(/Add a clear photo/i);
  await expect(page.locator("#report-address-error")).toContainText(/Add a nearby landmark/i);

  await page.locator(".form-sheet input[type='file']").setInputFiles({
    name: "garbage.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from("fake-image")
  });
  await page.getByRole("textbox", { name: /Landmark \/ Address/i }).fill("Near Unit 4 market");
  await page.getByRole("button", { name: /^Next$/i }).click();
  await expect(page.getByText(/Step 3 of 3/i)).toBeVisible();
  await page.getByRole("button", { name: /Submit Report/i }).click();
  const successScreen = page.locator(".submit-success-screen");
  await expect(successScreen.getByText(/Report submitted/i)).toBeVisible({ timeout: 20_000 });
  await expect(successScreen).toContainText(/We review every photo/i, { timeout: 20_000 });

  await successScreen.getByRole("button", { name: /Back to map/i }).click();
  await expect(successScreen).not.toBeVisible();
  await page.getByRole("button", { name: /^My Reports$/i }).click();
  const myReports = page.getByRole("dialog", { name: /^My Reports$/i });
  await expect(myReports).toBeVisible();
  const pendingRow = myReports.locator(".my-report-row").first();
  await expect(pendingRow).toContainText("Near Unit 4 market");
  await expect(pendingRow.locator(".status-chip")).toHaveText("Pending review");
  await expect(pendingRow).toContainText(/Ward \d+/);
});

test("browser Back asks before discarding a report draft", async ({ page }) => {
  await pinEnglish(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: /Start using map/i }).click().catch(() => undefined);
  await page.getByRole("button", { name: /Report a garbage dump/i }).first().click();
  await expect(page.getByRole("heading", { name: /^Report Garbage$/i })).toBeVisible();

  // Clean form: Back closes it silently (consumes the sentinel entry).
  await page.goBack();
  await expect(page.getByRole("heading", { name: /^Report Garbage$/i })).toHaveCount(0);

  // Dirty form: Back must ask, and Keep editing must preserve the draft.
  await page.getByRole("button", { name: /Report a garbage dump/i }).first().click();
  await page.getByPlaceholder(/Neighbourhood, market, colony/i).fill("Unit 4");
  await page.goBack();
  await expect(page.getByRole("heading", { name: /Discard this report/i })).toBeVisible();
  await page.getByRole("button", { name: /Keep editing/i }).click();
  await expect(page.getByPlaceholder(/Neighbourhood, market, colony/i)).toHaveValue("Unit 4");

  // Back again asks again (sentinel re-pushed); Discard really closes.
  await page.goBack();
  await expect(page.getByRole("heading", { name: /Discard this report/i })).toBeVisible();
  await page.getByRole("button", { name: /^Discard$/i }).click();
  await expect(page.getByRole("heading", { name: /^Report Garbage$/i })).toHaveCount(0);
});

test("deep links open contextual public sheets", async ({ page }) => {
  test.setTimeout(60_000);

  await page.goto("/ward/5");
  await expect(page.getByRole("heading", { name: "Ward 5" })).toBeVisible({ timeout: 30_000 });

  const reportPath = await getRuntimeReportPath(page);
  await page.addInitScript(() => {
    (window as unknown as { __openedUrls: string[] }).__openedUrls = [];
    window.open = ((url?: string | URL) => {
      (window as unknown as { __openedUrls: string[] }).__openedUrls.push(String(url ?? ""));
      return null;
    }) as typeof window.open;
  });
  await page.goto(reportPath);
  await expectReportSheetOpen(page);
  // Directions and calls go direct now — no preview dialog theatre.
  await page.getByRole("button", { name: /Get directions/i }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __openedUrls: string[] }).__openedUrls.join(" ")))
    .toContain("google.com/maps");
  await expect(page.getByRole("dialog", { name: /Open directions/i })).toHaveCount(0);
  await page.getByRole("button", { name: /Call BMC/i }).click();
  await expect(page.getByRole("dialog", { name: /^Call BMC$/i })).toHaveCount(0);
  await expectReportSheetOpen(page);
});

test("admin login route loads", async ({ page }) => {
  await page.goto("/admin");
  await expect(page.getByAltText("Amma Odisha")).toBeVisible();
  await expect(page.getByRole("heading", { name: /Amma Odisha Moderation/i })).toBeVisible();
  await expect(page.getByPlaceholder("Admin key")).toBeVisible();
});

test("admin login rejects an invalid key", async ({ page }) => {
  await page.goto("/admin");
  await page.getByPlaceholder("Admin key").fill("definitely-not-a-valid-admin-key");
  await page.getByRole("button", { name: /^Login$/i }).click();

  await expect(page.getByText("That admin key did not work. Check the key and try again.")).toBeVisible();
  await expect(page.getByPlaceholder("Admin key")).toBeVisible();
  await expect(page.getByRole("heading", { name: /Amma Odisha Moderation/i })).toBeVisible();
});
