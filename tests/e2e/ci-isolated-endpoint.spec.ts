import { expect, test } from "@playwright/test";

const base = process.env.BASE_PATH || "";
test.skip(process.env.HDMS_E2E_ISOLATED_BUILD !== "1", "Requires an isolated CI Pages export.");
test.use({ serviceWorkers: "block" });

for (const { path, action } of [
  { path: "/", action: "getPublicSystemDataAction" },
  { path: "/admin/", action: "getSystemDataAction" },
]) {
  test(`unmocked HDMS bootstrap on ${path} uses only the loopback fixture endpoint`, async ({ context, page }) => {
    const requests: Array<{ origin: string; action: unknown }> = [];
    await context.route("**/functions/v1/hdms-api", route => {
      const request = route.request();
      if (request.method() === "POST") {
        requests.push({ origin: new URL(request.url()).origin, action: request.postDataJSON()?.action });
      }
      return route.abort();
    });
    await page.goto(base + path);
    await expect.poll(() => requests[0]).toEqual({ origin: "http://127.0.0.1:39179", action });
  });
}
