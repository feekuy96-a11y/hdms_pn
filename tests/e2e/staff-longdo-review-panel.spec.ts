import { expect, test } from "@playwright/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StaffLongdoReview } from "../../components/admin/tabs/StaffLongdoReview";

type Point = [number, number];
const a: Point = [101.300, 6.8];
const b: Point = [101.320, 6.8];
const x: Point = [101.302, 6.81];
const y: Point = [101.318, 6.81];
const checkedAt = Date.parse("2026-12-06T03:25:00Z");

test("staff panel shows a corridor mismatch and incomplete closure snapshot without requesting or saving", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", r => requests.push(r.url()));
  await page.setContent(renderToStaticMarkup(createElement(StaffLongdoReview, {
    direction: "FORWARD", recordedLine: [a, x, y, b], matchedSteps: [[a, y], [y, x, b]],
    closureInput: Array(100).fill(null), checkedAt,
  })));

  await expect(page.getByRole("heading", { name: "ตรวจแนว A → B" })).toBeVisible();
  await expect(page.getByText("556 ม.", { exact: true })).toBeVisible();
  await expect(page.getByText("431 ม.", { exact: true })).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("ข้อมูลปิดทางไม่ครบ");
  await expect(page.getByRole("button")).toHaveCount(0);
  expect(requests).toEqual([]);
});

test("staff return panel does not substitute forward geometry or turn unavailable into clearance", async ({ page }) => {
  await page.setContent(renderToStaticMarkup(createElement(StaffLongdoReview, {
    direction: "REVERSE", recordedLine: null, matchedSteps: [[b, y, x, a]],
    closureInput: null, checkedAt,
  })));
  await expect(page.getByRole("heading", { name: "ตรวจแนว B → A" })).toBeVisible();
  await expect(page.getByText("ยังไม่มีแนวที่บันทึกหรือผล Longdo สำหรับทิศนี้ให้เทียบ")).toBeVisible();
  await expect(page.getByText("ผลเทียบแนวไม่ใช่การยืนยันว่าถนนผ่านได้")).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("อ่านข้อมูลปิดทางไม่ได้");
  await expect(page.locator("dd")).toHaveCount(0);
});

test("renders the selected direction without a form", () => {
  const html = renderToStaticMarkup(createElement(StaffLongdoReview, {
    direction: "REVERSE", recordedLine: null, matchedSteps: null, closureInput: null, checkedAt,
  }));
  expect(html).toContain("ตรวจแนว B → A");
  expect(html).toContain("อ่านข้อมูลปิดทางไม่ได้");
  expect(html).not.toMatch(/<(?:form|button|script)\b/);
});
