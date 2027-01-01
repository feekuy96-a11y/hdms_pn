import { expect, type Page } from "@playwright/test";

/** Enter a real consolidated registry, then launch its new-record editor. */
export async function openAdminEditor(page: Page, kind: "flood" | "detour", isMobile = false) {
  const flood = kind === "flood";
  const menu = page.getByRole("button", { name: flood ? "รายงานภัยพิบัติ" : "รายงานทางเลี่ยง", exact: true }).filter({ visible: true });
  await expect(menu).toHaveCount(1);
  if (isMobile) await menu.tap(); else await menu.click();
  const registry = page.getByRole("region", { name: flood ? "งานติดตามเหตุการณ์น้ำท่วม" : "งานจัดการเส้นทางเลี่ยง" });
  const add = registry.getByRole("button", { name: flood ? "เพิ่มเหตุการณ์" : "วาดทางเลี่ยงใหม่บนแผนที่", exact: true });
  if (isMobile) await add.tap(); else await add.click();
  const editor = page.getByRole("region", { name: "แบบฟอร์มจัดการข้อมูล" });
  await expect(editor.getByRole("heading", { name: flood ? "รายงานสถานการณ์น้ำท่วม" : "วาดและบันทึกทางเลี่ยง", exact: true })).toBeVisible();
}
