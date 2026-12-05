import { expect, test } from "@playwright/test";
import { splitDetourAdviceByDirection } from "../../lib/gis-utils";

test("an empty saved direction never inherits the other direction's turns", () => {
  const forward = "=== ทิศทางขาไป: จุด A → จุด B ===";
  const reverse = "=== ทิศทางขากลับ: จุด B → จุด A ===";
  const left = "1. เลี้ยวซ้าย";
  const uturn = "1. กลับรถ";
  expect(splitDetourAdviceByDirection([forward, left, reverse].join("\n"))).toEqual({
    forwardText: left, reverseText: "ยังไม่มีคำแนะนำการเดินทางขากลับ (B → A)",
  });
  expect(splitDetourAdviceByDirection([forward, reverse, uturn].join("\n"))).toEqual({
    forwardText: "ยังไม่มีคำแนะนำการเดินทางขาไป (A → B)", reverseText: uturn,
  });
  expect(splitDetourAdviceByDirection([forward, left, reverse, uturn].join("\n"))).toEqual({
    forwardText: left, reverseText: uturn,
  });
  expect(splitDetourAdviceByDirection(left).forwardText).toBe(left);
  expect(splitDetourAdviceByDirection(left, "FORWARD_ONLY").reverseText).toContain("เปิดใช้งานเฉพาะทิศทาง");
  expect(splitDetourAdviceByDirection(uturn, "REVERSE_ONLY").forwardText).toContain("เปิดใช้งานเฉพาะทิศทาง");
});
