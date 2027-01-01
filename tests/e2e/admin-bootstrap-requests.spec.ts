import { expect, test } from "@playwright/test";

const base = process.env.BASE_PATH || "";
test.use({ serviceWorkers: "block" });

test("admin bootstrap hydrates live data without a duplicate request and still refreshes", async ({ page }) => {
  const actions: unknown[] = [];
  let bootstraps = 0;
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type, apikey, authorization, x-client-info",
    "access-control-allow-methods": "POST, OPTIONS",
  };
  await page.route("**/functions/v1/hdms-api", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const action = request.postDataJSON()?.action;
    actions.push(action);
    if (action === "getSystemDataAction") bootstraps += 1;
    return route.fulfill({ headers, json: {
      updatedAt: "2026-11-27T00:00:00.000Z",
      floodRoutes: [], detourRoutes: [], timelineUpdates: [], mitigationProjects: [],
      highwayLayers: [], offices: [], mapStyles: null, systemSettings: { name: `HDMS startup fixture ${bootstraps}` },
      eventDetourLinks: [], eventSegments: [], floodEvents: [],
    } });
  });

  await page.goto(`${base}/admin/`);
  await expect(page.getByText("HDMS startup fixture 1", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "รีเฟรชข้อมูล", exact: true }).click();
  await expect(page.getByText("HDMS startup fixture 2", { exact: true })).toBeVisible();
  expect(actions).toEqual(["getSystemDataAction", "getSystemDataAction"]);

  await page.evaluate(() => {
    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("online"));
  });
  await expect.poll(() => actions).toEqual([
    "getSystemDataAction", "getSystemDataAction", "getAdminOperationalDataAction",
  ]);
});
