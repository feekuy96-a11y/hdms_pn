import type { Page } from "@playwright/test";

const payload = {
  updatedAt: "2026-11-27T00:00:00.000Z",
  floodRoutes: [], detourRoutes: [], timelineUpdates: [], mitigationProjects: [],
  highwayLayers: [], offices: [], mapStyles: null, systemSettings: {},
  eventDetourLinks: [], eventSegments: [], floodEvents: [],
};

export async function mockHdmsRead(page: Page, scope: "public" | "admin" = "public") {
  const actions = new Set(scope === "admin"
    ? ["getSystemDataAction", "getAdminOperationalDataAction", "getAdminStaticGisDataAction"]
    : ["getPublicSystemDataAction"]);
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type, apikey, authorization, x-client-info",
    "access-control-allow-methods": "POST, OPTIONS",
  };
  await page.route("**/functions/v1/hdms-api", route => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const { action } = request.method() === "POST" ? request.postDataJSON() ?? {} : {};
    return actions.has(action)
      ? route.fulfill({ headers, json: payload })
      : route.fulfill({ status: 405, headers, json: { error: "Unexpected HDMS test action" } });
  });
}
