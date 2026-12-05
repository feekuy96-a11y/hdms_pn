// Existing directional display parser and cleanup, shared verbatim by web and Edge.
/**
 * แยกคำแนะนำแบบ ๒ ทิศทาง (ขาไป A -> B และ ขากลับ B -> A)
 * ใช้ส่วนหัว "=== ทิศทาง... ===" อันแรกเป็นขาไป และอันที่สองเป็นขากลับ (ไม่สนว่าสะกดคำว่าขาไป/ขากลับถูกหรือไม่)
 * และคืนส่วนหัวเดิมมาด้วย เพื่อไม่ให้รายละเอียดตำบล/อำเภอในหัวข้อหายไปเมื่อแก้ข้อความ
 */
export function extractDirectionalAdvice(text: string): {
  forward: string;
  reverse: string;
  hasBoth: boolean;
  forwardHeader: string;
  reverseHeader: string;
} {
  if (!text) return { forward: "", reverse: "", hasBoth: false, forwardHeader: "", reverseHeader: "" };

  const headers = Array.from(text.matchAll(/===\s*ทิศทาง[^=\n]*===/g));
  if (headers.length >= 2) {
    const [first, second] = headers;
    const third = headers[2];
    const firstEnd = (first.index ?? 0) + first[0].length;
    const secondStart = second.index ?? 0;
    const secondEnd = secondStart + second[0].length;
    return {
      forward: text.slice(firstEnd, secondStart).trim(),
      reverse: text.slice(secondEnd, third ? third.index : undefined).trim(),
      hasBoth: true,
      forwardHeader: first[0],
      reverseHeader: second[0],
    };
  }

  return {
    forward: text.trim(),
    reverse: text.trim(),
    hasBoth: false,
    forwardHeader: "",
    reverseHeader: "",
  };
}

/**
 * แยกคำแนะนำการเดินทางของเส้นทางเลี่ยงออกเป็น ๒ ทิศทาง: ขาไป (A → B) และขากลับ (B → A)
 * สำหรับใช้แสดงผลสลับแท็บบนแผนที่และหน้าต่างรายละเอียด
 */
export function splitDetourAdviceByDirection(
  description: string,
  directionMode: string = "TWO_WAY"
): { forwardText: string; reverseText: string } {
  const desc = (description || "").trim();
  const forwardUnavailable = "ยังไม่มีคำแนะนำการเดินทางขาไป (A → B)";
  const reverseUnavailable = "ยังไม่มีคำแนะนำการเดินทางขากลับ (B → A)";
  if (!desc) return { forwardText: forwardUnavailable, reverseText: reverseUnavailable };

  if (directionMode === "FORWARD_ONLY") {
    return {
      forwardText: desc,
      reverseText: "เส้นทางเลี่ยงนี้เปิดใช้งานเฉพาะทิศทางขาไป (A → B) เท่านั้น กรุณาใช้เส้นทางอื่นสำหรับขากลับ",
    };
  }

  if (directionMode === "REVERSE_ONLY") {
    return {
      forwardText: "เส้นทางเลี่ยงนี้เปิดใช้งานเฉพาะทิศทางขากลับ (B → A) เท่านั้น กรุณาใช้เส้นทางอื่นสำหรับขาไป",
      reverseText: desc,
    };
  }

  // รองรับรูปแบบที่มีส่วนหัว === ทิศทาง... === ๒ ส่วน (แม้พิมพ์หัวข้อขากลับผิดเป็น "ทิศทางขาไป: จุด B → จุด A")
  const extracted = extractDirectionalAdvice(desc);
  if (extracted.hasBoth) {
    return {
      forwardText: extracted.forward || forwardUnavailable,
      reverseText: extracted.reverse || reverseUnavailable,
    };
  }

  const markers = [
    "=== ทิศทางขากลับ",
    "ทิศทางขากลับ: จุด B → จุด A ===",
    "ทิศทางขากลับ:",
    "ขากลับ (จุด B → จุด A):",
    "ขากลับ:",
  ];

  for (const marker of markers) {
    const idx = desc.indexOf(marker);
    if (idx !== -1) {
      let forward = desc.substring(0, idx).trim();
      let reverse = desc.substring(idx).trim();
      // ตัดหัวข้อนำทางเดิมออกเพื่อให้เนื้อหากระชับสวยงาม
      forward = forward.replace(/^===?\s*ทิศทางขาไป[^=]*===?\s*/i, "").trim();
      reverse = reverse.replace(/^===?\s*ทิศทางขากลับ[^=]*===?\s*/i, "").trim();
      return {
        forwardText: forward || desc,
        reverseText: reverse || desc,
      };
    }
  }

  // กรณีไม่มีคำแนะนำแยกสำหรับขากลับ (B → A): ห้ามคัดลอกขั้นตอนเลี้ยวของขาไปมาแสดงซ้ำ
  // เพราะทิศทางเลี้ยวซ้าย/ขวาจะผิดด้าน คงไว้เฉพาะข้อมูลสรุประยะทาง/สภาพทางเพื่อให้ UI แสดงอย่างปลอดภัย
  const metaLines = desc
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^([-•–]\s*)?(?:รวมระยะทาง|ระยะเวลาเดินทาง|ใช้เวลาเดินทาง|สภาพเส้นทาง)/i.test(line))
    .map((line) => (/^[-•–]/.test(line) ? line : `- ${line}`));

  return {
    forwardText: desc,
    reverseText: [
      "ยังไม่มีคำแนะนำเลี้ยวทีละขั้นสำหรับทิศทางขากลับ (B → A) — โปรดใช้ปุ่มนำทาง Google Maps (ขากลับ B → A) หรือสังเกตป้ายแนะนำทางเลี่ยงในพื้นที่",
      ...metaLines,
    ].join("\n"),
  };
}

const distanceValue = String.raw`([0-9๐-๙,]+(?:\.[0-9๐-๙]+)?)\s*(กิโลเมตร|เมตร|กม\.?|ม\.?)`;
const stepDistance = new RegExp(String.raw`\s*\((?:ระยะทาง\s*)?${distanceValue}\)\s*$|\s+ระยะทาง\s*${distanceValue}\s*$`);
const digits = (s: string) => s.replace(/[๐-๙]/g, d => String(d.charCodeAt(0) - 0x0e50)).replace(/,/g, "");

function publicSavedStepDistance(line: string): string {
  return line.replace(stepDistance, (_, a: string, aUnit: string, b: string, bUnit: string) => {
    const quantity = Number(digits(a ?? b));
    const km = /^(?:กม|กิโล)/.test(aUnit ?? bUnit);
    const meters = km ? quantity * 1000 : quantity;
    // Older auto-generated advice rounded maneuvers to a whole meter.
    // At or below one meter that legacy value is not a useful travel length.
    return Number.isFinite(meters) && meters > 1 ? ` (ระยะทาง ${quantity.toFixed(2)} ${km ? "กม." : "ม."})` : "";
  });
}

export function cleanPublicDetourAdvice(text: string, keepHeadings = false): string {
  return text.split(/\r?\n/).map(line => {
    const heading = line.match(/^\s*={2,}\s*(.*?)\s*={2,}\s*$/);
    if (heading) return keepHeadings ? heading[1] : "";
    if (!keepHeadings && /^\s*(?:ทิศทาง)?ขา(?:ไป|กลับ)[^:\n]*[:：]\s*$/.test(line)) return "";
    return publicSavedStepDistance(line.replace(/(?:บริเวณ[ \t]*){2,}/g, "บริเวณ ")).trim();
  }).filter(Boolean).join("\n");
}
