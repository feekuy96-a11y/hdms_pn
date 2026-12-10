import { expect, test } from "@playwright/test";

test.skip(process.env.HDMS_OWNER_SESSION_BROWSER_QA !== "1", "Isolated owner-session build only");

const authOrigin = "http://127.0.0.1:39179";
const user = {
  id: "e9788612-d9d2-404a-8165-51975e1e3e59",
  aud: "authenticated",
  role: "authenticated",
  email: "owner@example.invalid",
  email_confirmed_at: "2026-12-09T00:00:00Z",
  created_at: "2026-12-09T00:00:00Z",
  app_metadata: { provider: "email" },
  user_metadata: {},
  is_anonymous: false,
};
const data = { floodRoutes: [], detourRoutes: [], highwayLayers: [], mitigationProjects: [], offices: [], systemSettings: {} };

test("same admin URL verifies an isolated native owner and clears the session on signout", async ({ page, baseURL }) => {
  const base = baseURL! + (process.env.BASE_PATH || "");
  const origin = new URL(base).origin;
  const sessionToken = [
    Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url"),
    Buffer.from(JSON.stringify({ sub: user.id, role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url"),
    "fixture-only",
  ].join(".");
  const trace = { otp: 0, exchanges: 0, statuses: 0, mutations: 0, adminReads: 0 };
  await page.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === origin) return route.continue();
    if (url.origin !== authOrigin) return route.abort();
    const originHeaders = { "access-control-allow-origin": origin, "access-control-allow-methods": "GET,POST,OPTIONS", "access-control-allow-headers": "*" };
    const fulfill = (json: unknown, status = 200) => route.fulfill({ status, headers: originHeaders, json });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: originHeaders });
    if (url.pathname === "/auth/v1/otp") {
      const body = request.postDataJSON();
      expect(body.email).toBe(user.email);
      expect(body.create_user).toBe(false);
      expect(body.code_challenge_method).toBe("s256");
      expect(body.code_challenge).toBeTruthy();
      expect(url.searchParams.get("redirect_to")).toBe("https://feekuy96-a11y.github.io/hdms_pn/admin/");
      trace.otp++;
      return fulfill({});
    }
    if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "pkce") {
      const body = request.postDataJSON();
      expect(body.auth_code).toBe("owner-code-fixture");
      expect(body.code_verifier).toBeTruthy();
      trace.exchanges++;
      return fulfill({ access_token: sessionToken, token_type: "bearer", expires_in: 3600, refresh_token: "fixture-refresh", user });
    }
    if (url.pathname === "/auth/v1/user") return fulfill(user);
    if (url.pathname === "/auth/v1/logout") return route.fulfill({ status: 204, headers: originHeaders });
    if (url.pathname === "/functions/v1/hdms-api") {
      const action = request.postDataJSON()?.action;
      if (action === "getSiteOwnerRouteStatusAction") {
        trace.statuses++;
        return fulfill({ owner: request.headers().authorization === ("Bearer " + sessionToken) });
      }
      if (["getSystemDataAction", "getAdminOperationalDataAction", "getAdminStaticGisDataAction"].includes(action)) {
        trace.adminReads++;
        expect(request.headers().authorization).toBe("Bearer " + sessionToken);
        return fulfill(data);
      }
      if (typeof action === "string" && action.startsWith("get")) return fulfill(data);
      trace.mutations++;
    }
    if (url.pathname.startsWith("/rest/v1/")) return fulfill(data);
    return route.abort();
  });

  await page.goto(base + "/admin/");
  const locked = page.getByText("ยืนยันบัญชีเจ้าของเพื่อเปิดพื้นที่จัดการข้อมูล");
  await expect(locked).toBeVisible();
  expect(trace.adminReads).toBe(0);
  const panel = page.locator('details[aria-label="บัญชีเจ้าของ"]');
  await panel.locator("summary").click();
  await panel.getByLabel("อีเมลบัญชีเจ้าของ").fill(user.email);
  await panel.getByRole("button", { name: "ส่งลิงก์ยืนยัน" }).click();
  await expect(panel.getByText("เปิดลิงก์ยืนยันที่ได้รับจากอีเมลในเบราว์เซอร์นี้")).toBeVisible();
  expect(trace.otp).toBe(1);
  await page.goto(base + "/admin/?code=owner-code-fixture");
  await panel.locator("summary").click();
  await expect(panel.getByText("ยืนยันบัญชีเจ้าของแล้ว")).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(new URL(base + "/admin/").pathname);
  expect(trace.exchanges).toBe(1);
  expect(trace.statuses).toBeGreaterThan(0);
  await expect(locked).toBeHidden();
  await expect.poll(() => trace.adminReads).toBeGreaterThan(0);
  await panel.getByRole("button", { name: "ออกจากบัญชี" }).click();
  await expect(panel.getByLabel("อีเมลบัญชีเจ้าของ")).toBeVisible();
  await expect(locked).toBeVisible();
  expect(trace.mutations).toBe(0);
});
