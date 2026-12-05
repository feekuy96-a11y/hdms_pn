import { readClosureIntake } from "./contract.ts";

Deno.test("closure intake accepts bounded [longitude, latitude] and rejects extra/private fields", () => {
  const valid = { highway: "43", kmA: "1+000", kmB: "2+000", detail: "  ตัวอย่าง  ", note: "", areaA: "", areaB: "", landmarkA: "", landmarkB: "", begins: "", ends: "", line: [[101.25, 6.86], [101.24, 6.85]] };
  if (readClosureIntake(valid)?.detail !== "ตัวอย่าง") throw Error("valid fixture not normalized");
  const bad = [null, {}, {...valid, photo: "https://example.invalid/private"}, {...valid, detail: "x".repeat(501)},
    {...valid, highway: "43/10"}, {...valid, kmA: "1+0"}, {...valid, line: [[6.86, 101.25], [6.85, 101.24]]},
    {...valid, line: [[101.25, 6.86], [101.25, 6.86]]}, {...valid, line: [[101.25, 6.86], [0, 0]]}];
  if (bad.some(item => readClosureIntake(item) !== null)) throw Error("unsafe fixture was accepted");
});
