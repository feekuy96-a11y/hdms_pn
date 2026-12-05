import { expect, test } from "@playwright/test";
import type { DraftRecord } from "../../lib/aggregate-detour-draft-api";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO8Z6RYAAAAASUVORK5CYII=";
type Side = "ab" | "ba";

test("managed form saves each direction using its own revision and reopens both from the broker", async ({ page, baseURL, isMobile }) => {
  test.skip(process.env.HDMS_TEST_MANAGED_SPLIT_FORM !== "1", "requires the isolated managed editor fixture");
  const origin = "https://hdms-owner-detour-editor.fixture42.chatgpt.site";
  const base = process.env.BASE_PATH || "";
  const local = new URL(baseURL!).origin;
  const title = "ร่างทดสอบแยกฝั่ง";
  const record: DraftRecord & { directionRevisions: Record<Side, number> } = {
    detourId: "D2-6caf7d42-d539-4ad6-a98a-f8d858a96b68", revision: 9,
    directionRevisions: { ab: 0, ba: 0 },
    shared: { name: title, mode: "TWO_WAY", status: "DRAFT" },
    details: {},
  };
  let enabled = false;
  const revisions: [Side, number][] = [];
  const photos = new Set<string>();
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin === local) return route.continue();
    if (/\/functions\/v1\/hdms-api\/?$/.test(url.pathname)) return route.fulfill({ json: {
      updatedAt: "2026-12-04T10:00:00Z", floodRoutes: [], detourRoutes: [], highwayLayers: [], offices: [],
      timelineUpdates: [], mitigationProjects: [], systemSettings: { name: "ระบบทดสอบ", org: "ทดสอบ", phone: "1586" },
    } });
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/owner/split-session") {
      return enabled ? route.fulfill({ json: { authenticated: true, canWrite: true } }) : route.fulfill({ status: 403 });
    }
    if (url.pathname === "/api/owner/split-drafts") {
      expect(enabled).toBe(true);
      const input = route.request().postDataJSON();
      if (input.action === "listDrafts") return route.fulfill({ json: { items: [record] } });
      expect(input.detourId).toBe(record.detourId);
      if (input.action === "saveDraftDirection") {
        const direction: Side = input.direction;
        expect(input).not.toHaveProperty("expectedRevision");
        expect(input.expectedDirectionRevision).toBe(record.directionRevisions[direction]);
        revisions.push([direction, input.expectedDirectionRevision]);
        const { details } = input;
        for (const endpoint of ["start", "end"] as const) {
          expect(details[endpoint].newPhoto).toEqual({ mimeType: "image/png", dataBase64: png });
          delete details[endpoint].newPhoto;
          details[endpoint].url = "/api/owner/split-media/fixture-" + direction + "-" + endpoint;
        }
        record.details[direction] = details;
        record.directionRevisions[direction]++;
        record.revision++;
      } else expect(input.action).toBe("readDraft");
      return route.fulfill({ json: record });
    }
    if (url.pathname.startsWith("/api/owner/split-media/")) {
      photos.add(url.pathname);
      return route.fulfill({ contentType: "image/png", body: Buffer.from(png, "base64") });
    }
    const upstream = await route.fetch({ url: new URL((url.pathname === "/" ? base + "/qa-managed-split/" : url.pathname) + url.search, baseURL).href, maxRedirects: 0 });
    return route.fulfill({ response: upstream });
  });
  const click = (button: ReturnType<typeof page.getByRole>) => isMobile ? button.tap() : button.click();
  await page.goto(base + "/admin/");
  const nav = isMobile ? page.getByRole("navigation", { name: "เมนูจัดการแอดมินมือถือ" }) : page.getByRole("complementary");
  await click(nav.getByRole("button", { name: "รายการทางเลี่ยง", exact: isMobile }).first());
  await expect(page.getByRole("heading", { name: "เส้นทางเลี่ยงทั้งหมด" })).toBeVisible();
  const entry = page.getByRole("link", { name: "เปิดฟอร์มทางเลี่ยงแยกฝั่ง (ส่วนตัว)", exact: true });
  await expect(entry).toHaveAttribute("href", origin + "/");
  await click(entry);
  await expect(page).toHaveURL(origin + "/");
  await expect(page.getByRole("region", { name: "สิทธิ์แบบฟอร์มทางเลี่ยงแยกฝั่ง" }).getByRole("alert")).toContainText("ยังไม่พบสิทธิ์เจ้าของ");
  await expect(page.getByRole("button", { name: "เปิดรายการร่างแยกฝั่ง" })).toHaveCount(0);
  enabled = true;
  await page.reload();
  async function reopen() {
    await click(page.getByRole("button", { name: "เปิดรายการร่างแยกฝั่ง" }));
    await click(page.getByRole("button", { name: title, exact: true }));
    await expect(page.getByText("เปิดร่าง: " + title, { exact: true })).toBeVisible();
  }
  await reopen();
  const sideName = { ab: "A → B", ba: "B → A" };
  const photoTab = { start: /\(ต้นทาง\)$/, end: /\(ปลายทาง\)$/ };
  const starts = { ab: "6.92, 101.32", ba: "6.90, 101.30" };
  const ends = { ab: "6.93, 101.33", ba: "6.91, 101.31" };
  async function openSide(side: Side) {
    const editor = page.getByRole("region", { name: "จัดการทางเลี่ยงแยกฝั่ง" });
    await click(editor.getByRole("button", { name: sideName[side], exact: false }));
    return editor.getByRole("region", { name: "แผงแก้ไขทิศ " + sideName[side] });
  }
  for (const side of ["ba", "ab"] as const) {
    const panel = await openSide(side);
    await panel.getByRole("textbox", { name: /^ต้นทาง/ }).fill(starts[side]);
    await panel.getByRole("textbox", { name: /^ปลายทาง/ }).fill(ends[side]);
    await click(panel.getByRole("button", { name: "ใช้เส้นตรงระหว่างหมุด" }));
    for (const point of ["start", "end"] as const) {
      await click(panel.getByRole("button", { name: photoTab[point] }));
      await panel.getByLabel(/^รูป(ต้นทาง|ปลายทาง) [AB]$/).setInputFiles({ name: "fixture.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
    }
    await click(panel.getByRole("button", { name: "บันทึกทิศ " + sideName[side], exact: true }));
    await expect(panel).toHaveCount(0);
    await page.reload();
    await reopen();
  }
  expect(revisions).toEqual([["ba", 0], ["ab", 0]]);
  for (const side of ["ba", "ab"] as const) {
    const panel = await openSide(side);
    await expect(panel.getByRole("textbox", { name: /^ต้นทาง/ })).toHaveValue(starts[side].split(", ").map(Number).join(", "));
    await expect(panel.getByRole("textbox", { name: /^ปลายทาง/ })).toHaveValue(ends[side].split(", ").map(Number).join(", "));
    for (const point of ["start", "end"] as const) {
      await click(panel.getByRole("button", { name: photoTab[point] }));
      await expect(panel.getByRole("img", { name: /^รูปที่บันทึกไว้/ })).toHaveAttribute("src", origin + "/api/owner/split-media/fixture-" + side + "-" + point);
    }
    await click(panel.getByRole("button", { name: "ยกเลิกการแก้ฝั่งนี้" }));
  }
  await expect.poll(() => photos.size).toBe(4);
});
