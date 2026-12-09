import { expect, test } from "@playwright/test";
import {
  formatPublicFloodCardTime,
  formatPublicFloodDetailTime,
  formatPublicFloodHistoryTime,
  resolvePublicFloodTimestamp,
} from "../../components/public/public-flood-time";

test("flood timestamps use Bangkok across UTC midnight and real source precedence", () => {
  const timestamp = "2026-12-01T20:30:00Z";
  const close = "2026-12-01T20:30:00+00:00";
  const precedence = resolvePublicFloodTimestamp(timestamp, { updatedAt: "2026-12-03T10:00:00Z" });
  expect(precedence?.toISOString()).toBe("2026-12-01T20:30:00.000Z");
  expect(formatPublicFloodCardTime(precedence, Date.parse("2026-12-10T00:00:00Z"))).toBe("รายงานอัปเดต 2 ธ.ค. 69");
  expect(formatPublicFloodDetailTime(precedence)).toBe("2/12/2569 03:30:00");
  expect(formatPublicFloodHistoryTime(close)).toBe("2/12/69 03:30 น.");
  expect(formatPublicFloodHistoryTime(timestamp, true)).toBe("03:30 น.");

  const metadataOnly = resolvePublicFloodTimestamp(undefined, JSON.stringify({ updatedAt: "2026-12-02T13:15:00+07:00" }));
  expect(formatPublicFloodDetailTime(metadataOnly)).toBe("2/12/2569 13:15:00");
  expect(formatPublicFloodCardTime(metadataOnly, Date.parse("2026-12-02T06:40:00Z"))).toBe("รายงานอัปเดต 25 นาทีที่แล้ว");
  expect(resolvePublicFloodTimestamp("invalid", { updatedAt: timestamp })).toEqual(precedence);
});

test("missing or invalid flood timestamps never display a newly generated update", () => {
  for (const missing of [undefined, null, "", "invalid", "2026-12-01T20:30:00"]) {
    const date = resolvePublicFloodTimestamp(missing, { updatedAt: missing });
    expect(date).toBeNull();
    expect(formatPublicFloodCardTime(date)).toBe("ยังไม่ทราบเวลารายงาน");
    expect(formatPublicFloodDetailTime(date)).toBe("ไม่ระบุ");
    expect(formatPublicFloodHistoryTime(missing)).toBe("ไม่ระบุเวลา");
    expect(formatPublicFloodHistoryTime(missing, true)).toBe("ไม่ระบุเวลา");
  }
});
