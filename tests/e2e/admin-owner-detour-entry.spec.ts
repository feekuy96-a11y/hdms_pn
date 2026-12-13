import { expect, test } from "@playwright/test";
import { resolveAdminOwnerDetourEntry } from "../../lib/admin-owner-detour-entry";

const example = "https://hdms-owner-detour-editor.fixture42.chatgpt.site/";
const base = process.env.BASE_PATH || "";
const linkName = "เปิดฟอร์มทางเลี่ยงแยกฝั่ง (ส่วนตัว)";

test("owner entry accepts the dedicated Sites class and only an exact HTTPS root", () => {
  expect(resolveAdminOwnerDetourEntry(example)).toBe(example);
  expect(resolveAdminOwnerDetourEntry(example.slice(0, -1))).toBe(example);
  for (const bad of [undefined, "", " " + example, example + "\n", example + "?token=dummy", example + "#draft",
    example + "admin/", example.replace("https:", "http:"), example.replace("fixture42.", ""), example.replace("editor.", "fake."),
    example.replace("chatgpt.site", "chatgpt.site.invalid"), example.replace("https://", "https://identity@"),
    example.replace("site/", "site:443/"), "//hdms-owner-detour-editor.fixture42.chatgpt.site/"]) {
    expect(resolveAdminOwnerDetourEntry(bad)).toBeUndefined();
  }
});

test("Admin entry leaves the normal detour action unchanged and never prefetches or embeds the private editor", async ({ page, isMobile, context }) => {
  const accepted = process.env.NEXT_PUBLIC_HDMS_OWNER_SPLIT_EDITOR_READY_ORIGIN === example;
  const requests: { url: string; method: string; kind: string; referrer?: string; main: boolean }[] = [];
  await page.route("**/functions/v1/hdms-api*", route => route.fulfill({ json: {
    floodRoutes: [], detourRoutes: [], timelineUpdates: [], mitigationProjects: [], highwayLayers: [], offices: [], mapStyles: null,
    systemSettings: { name: "ระบบทดสอบ", org: "แขวงทางหลวงปัตตานี", phone: "1586" },
  } }));
  await page.route("https://*.chatgpt.site/**", async route => {
    const request = route.request();
    requests.push({ url: request.url(), method: request.method(), kind: request.resourceType(),
      referrer: (await request.allHeaders()).referer, main: request.frame() === page.mainFrame() });
    await route.fulfill({ contentType: "text/html; charset=utf-8", body: '<h1 lang="th">ฟอร์มทางเลี่ยงสมมุติ</h1>' });
  });
  await page.goto(base + "/admin/");
  const nav = isMobile ? page.getByRole("navigation", { name: "เมนูจัดการแอดมินมือถือ" }) : page.getByRole("complementary");
  const menu = nav.getByRole("button", { name: "รายการทางเลี่ยง", exact: isMobile }).first();
  if (isMobile) await menu.tap(); else await menu.click();
  await expect(page.getByRole("heading", { name: "เส้นทางเลี่ยงทั้งหมด" })).toBeVisible();
  await expect(page.getByRole("button", { name: "วาดทางเลี่ยงใหม่บนแผนที่" })).toBeVisible();
  const link = page.getByRole("link", { name: linkName, exact: true });
  await expect(link).toHaveCount(accepted ? 1 : 0);
  await expect(page.locator("iframe[src*='chatgpt.site']")).toHaveCount(0);
  expect(requests).toEqual([]);
  if (!accepted) return;
  await expect(link).toHaveAttribute("href", example);
  await expect(link).toHaveAttribute("target", "_top");
  await expect(link).toHaveAttribute("referrerpolicy", "no-referrer");
  if (isMobile) await link.tap(); else await link.click();
  await expect(page).toHaveURL(example);
  await expect(page.getByRole("heading", { name: "ฟอร์มทางเลี่ยงสมมุติ" })).toBeVisible();
  expect(context.pages()).toEqual([page]);
  expect(requests).toEqual([{ url: example, method: "GET", kind: "document", main: true, referrer: undefined }]);
});
