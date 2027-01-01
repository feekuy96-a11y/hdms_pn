import { expect, test } from "@playwright/test";
import { ROADNET_CSV_HEADERS } from "../../tools/roadnet-registry/roadnet-csv.mjs";

const base = process.env.BASE_PATH || "";
const sentinel = "no-transport-roadnet-fixture";
const registry = (start: string, end: string) =>
  ["099", "Fixture district", "0007", "0081", "0002", "Fixture depot", "Fixture section", start, end, "", "", sentinel];
const row = (start: string, end: string) => [start, end, "10", "5", "5", sentinel, "", ""];
const pavement = ["0+650", "0+750", "0.100", "0.200", "4", "4", "0", "", "1.250", "", "",
  "", "", "วัสดุพื้นผิว", "", "", "", sentinel];
const csv = (kind: keyof typeof ROADNET_CSV_HEADERS, data: string[][]) => ({
  name: sentinel + "-" + kind + ".csv",
  mimeType: "text/csv",
  buffer: Buffer.from("\uFEFF" + [ROADNET_CSV_HEADERS[kind].join(","), ...data.map(cells => cells.join(","))].join("\r\n") + "\r\n"),
});

test("Roadnet preview is opt-in and keeps file data on the device", async ({ page }) => {
  await page.goto(base + "/admin/");
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.getByRole("link", { name: "ตรวจไฟล์ Roadnet3" })).toHaveCount(0);
  await page.goto(base + "/admin/roadnet/");
  await expect(page.getByText("หน้าตรวจไฟล์ไม่ได้เปิดจากทางเข้าที่กำหนด")).toBeVisible();
  await expect(page.getByLabel("เลือกไฟล์ CSV")).toHaveCount(0);

  await page.goto(base + "/admin/roadnet/?preview=csv");
  await expect(page.getByRole("heading", { name: "ตรวจไฟล์ Roadnet3", exact: true })).toBeVisible();
  const requests: { location: string; body: string | null; type: string }[] = [];
  page.on("request", request => requests.push({
    location: request.url(), body: request.postData(), type: request.resourceType(),
  }));
  const sourceType = page.getByLabel("ประเภทไฟล์");
  const file = page.getByLabel("เลือกไฟล์ CSV");
  const result = page.getByRole("region", { name: "ผลตรวจไฟล์" });
  await sourceType.selectOption("row");
  await expect(file).toBeDisabled();

  await sourceType.selectOption("registry");
  await file.setInputFiles(csv("registry", [registry("0+000", "0+400"), registry("0+600", "1+000")]));
  await expect(result).toContainText("แถวที่อ่านได้ 2");
  await expect(result).toContainText("กม. 0+000–0+400");
  await expect(result).toContainText("กม. 0+600–1+000");
  await sourceType.selectOption("row");
  await expect(result).toHaveCount(0);
  await expect(file).toBeDisabled();

  const select = page.getByLabel("ช่วงสายทางจากทะเบียน");
  const first = "แขวง 099 · ทล.0007 · ตอน 0081 · กม. 0+000–0+400";
  const second = "แขวง 099 · ทล.0007 · ตอน 0081 · กม. 0+600–1+000";
  await expect(select.getByRole("option")).toHaveCount(3);
  await select.selectOption({ label: first });
  await file.setInputFiles(csv("row", [row("0+050.25", "0+250")]));
  await expect(result).toContainText("แถวที่อ่านได้ 1 · ข้อผิดพลาด 0");
  await expect(result).toContainText("กม. 0+050.25–0+250");

  await file.setInputFiles(csv("row", [row("0+350", "0+650")]));
  await expect(result).toContainText("แถวที่อ่านได้ 0 · ข้อผิดพลาด 1");
  await expect(result).toContainText("แถว 2: ช่วง กม. อยู่นอกช่วงที่เลือก");
  await expect(result.getByRole("list", { name: "ช่วง กม. ที่อ่านได้" })).toHaveCount(0);
  await select.selectOption({ label: second });
  await expect(result).toHaveCount(0);
  await sourceType.selectOption("pavement");
  await expect(file).toBeDisabled();
  await select.selectOption({ label: second });
  const pavementWithoutCounts = ["0+750", "0+850", ...Array<string>(16).fill("")];
  await file.setInputFiles(csv("pavement", [pavement, pavementWithoutCounts]));
  await expect(result).toContainText("แถวที่อ่านได้ 2 · ข้อผิดพลาด 0");
  await expect(result).toContainText("กม. 0+650–0+750 · ระยะทาง 0.1 กม. · เทียบ 2 ช่อง 0.2 กม. · ช่องรวม 4 · ซ้าย 4 · ขวา 0 · กว้างฉนวนกั้นกลาง 1.25 ม.");
  await expect(result).toContainText("กม. 0+750–0+850 · ระยะทาง – · เทียบ 2 ช่อง – · ช่องรวม – · ซ้าย – · ขวา – · กว้างฉนวนกั้นกลาง –");
  await expect(result).toContainText("CSV มีคอลัมน์ Eq เดียวและไม่ระบุชนิดผิวแยกตามช่องจราจร");
  await expect(page.getByRole("button", { name: /บันทึก|นำเข้า/ })).toHaveCount(0);
  await expect(page.getByText(sentinel, { exact: false })).toHaveCount(0);
  expect(requests.filter(r => r.body !== null || ["xhr", "fetch", "websocket", "eventsource", "ping"].includes(r.type)
    || r.location.includes(sentinel))).toEqual([]);
  expect(await page.evaluate(marker =>
    [localStorage, sessionStorage].some(store => JSON.stringify(Object.entries(store)).includes(marker)), sentinel)).toBe(false);
});
