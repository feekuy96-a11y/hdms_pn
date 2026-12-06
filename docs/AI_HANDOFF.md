# AI Handoff — สถานะร่วมของโครงการ HDMS_PN

> สรุปสถานะที่ตรวจยืนยัน ณ 6 ธันวาคม 2026 เวลา 16:00 น. (ไทย) ไม่ใช่ไฟล์กฎหรือสถานะสด ก่อนปล่อยให้เทียบ commit ที่จะปล่อยกับ CI, GitHub Pages และเว็บจริงอีกครั้ง

## ล่าสุดที่ตรวจยืนยันแล้ว

| งาน | สถานะและหลักฐาน |
| --- | --- |
| รุ่นเว็บล่าสุดที่ตรวจจาก Pages | [Pages run 47630481969](https://github.com/feekuy96-a11y/hdms_pn/actions/runs/47630481969) ปล่อย commit `1724250` สำเร็จ [CI หลังรวม](https://github.com/feekuy96-a11y/hdms_pn/actions/runs/47629588107) ผ่าน |
| เทียบเส้น Longdo จากแอดมิน | [#373](https://github.com/feekuy96-a11y/hdms_pn/pull/373) เปิดกล่องเทียบแนวที่เผยแพร่ของ ปน.2065 บนเว็บจริงได้ ตรวจถึงปุ่มเปรียบเทียบ ไม่ได้กดเรียก Longdo หรือบันทึกแทน ไม่ใช่ระบบสร้างคำแนะนำอัตโนมัติ |
| ทางเลี่ยงแยกทิศและหน้าอ่าน | [#366](https://github.com/feekuy96-a11y/hdms_pn/pull/366) และ [#375](https://github.com/feekuy96-a11y/hdms_pn/pull/375) เปิดบนเว็บแล้ว หน้าอ่านอัปเดตจาก Supabase ขณะเปิดแท็บ ไม่ต้องรีเฟรชเอง เป็นข้อมูลจากพื้นที่แยก ไม่ใช่ข้อมูลเส้นทางจริง; การบันทึกพร้อมเปิดอีกเครื่องผ่านชุดตรวจแยก ไม่ได้สร้างรายการใหม่บนเว็บจริงแทนผู้ใช้ |
| หมุดเลี้ยวและกลับรถในพื้นที่แยก | [#376](https://github.com/feekuy96-a11y/hdms_pn/pull/376) เปิดฟอร์มแอดมินและ [หน้าดูผล](https://feekuy96-a11y.github.io/hdms_pn/detour-map/) บนเว็บจริงได้ อ่านจาก Supabase ไม่ได้บันทึกแทนผู้ใช้ หน้าดูผลไม่มีปุ่มแก้ไข; พบถ้อยคำเดิมหนึ่งบรรทัดหลังเปิดฟอร์มรายทิศ แยกแก้ใน [#379](https://github.com/feekuy96-a11y/hdms_pn/pull/379) |
| PDCA ก่อนเริ่มงาน | [#377](https://github.com/feekuy96-a11y/hdms_pn/pull/377) รวม `AGENTS.md` และ [เช็กลิสต์ PDCA](ai-playbooks/release.md) แล้ว เปิดสกิลและปลั๊กอินที่ตรงงานก่อนทุกครั้ง |
| ลดโค้ดซ้ำหน้าแอดมิน | [#374](https://github.com/feekuy96-a11y/hdms_pn/pull/374) ขึ้นเว็บแล้ว ตรวจป้ายสถานะงานเบื้องหลังทั้งสี่ป้ายบนเว็บจริง ไม่ได้สั่งส่งงานซ้ำ |

สถานะเปิดและขั้นถัดไปอยู่ใน [BACKLOG](BACKLOG.md) ส่วนข้อจำกัดที่ตรวจยืนยันอยู่ใน [KNOWN_ISSUES](KNOWN_ISSUES.md) ประวัติเก่าด้านล่างใช้เป็นหลักฐานย้อนหลัง ไม่ใช่สถานะเว็บปัจจุบัน.

## ก่อนเริ่มงานทุกครั้ง

1. อ่าน `AGENTS.md` และหัวข้อ «ล่าสุดที่ตรวจยืนยันแล้ว» ด้านบน แล้วอ่านส่วนอื่นเฉพาะที่เกี่ยวข้อง
2. รัน `git fetch origin`; ตรวจ `origin/main`, branch ปัจจุบัน และ `git status --short` ก่อนแก้ไฟล์
3. ห้ามเขียนทับไฟล์ที่มีการแก้ค้างอยู่ และห้ามแก้จาก SHA เก่าหรือจากรายงานเก่าโดยไม่เทียบกับ `origin/main`
4. อ่านเอกสารตามงาน: `docs/ARCHITECTURE.md`, `docs/UI_CONTRACT.md`, `docs/PLAYBOOKS.md`, `docs/BACKLOG.md`, `docs/KNOWN_ISSUES.md`, `docs/ADMIN_ROADMAP.md`; ใช้ `docs/archive/history/CHANGELOG.md`, `docs/archive/history/SUPPLEMENTAL_RULES.md` และ `docs/archive/history/DECISION_LOG.md` แบบค้นคำ (`grep`) เท่านั้น

## สิ่งที่เพิ่งเปลี่ยนและห้ามทำย้อนกลับโดยไม่ตั้งใจ

- สถานะจราจร 5 ค่าใช้ `lib/traffic-presentation.ts` (`getTrafficPresentation`, `TRAFFIC_STATUS_OPTIONS`, `formatRelativeUpdateTime`) เป็นแหล่งความจริงเดียวทั้งหน้าประชาชน แผนที่ (`LongdoGisMap.tsx`) และแอดมิน (R1)
- การ์ดทะเบียนเหตุการณ์แอดมิน (`IncidentRegistryTab.tsx`) และฟอร์มมาตรฐาน (`MapManagementTab.tsx`) ซ่อนรหัส `FL-...` จาก UI ปกติ, ใช้ CSS Container Queries (`.doh-incident-container`) รองรับการย่อขยายแผงซ้าย, ตัดตัวเลือก `"รอตรวจสอบสถานะ"` ออกจาก dropdown (บันทึกแล้วถือว่าตรวจสอบแล้ว `status_verified: true`), และแสดงป้าย `"⚠️ ข้อมูลไม่ครบ"` จาก `getFloodCompletenessIssues()` เฉพาะเมื่อข้อมูลขาด
- หน้าประชาชน: ชิปสายทางแยกตามแท็บ (น้ำท่วมใช้ `ทล.` ของเหตุ active; ทางเลี่ยงใช้สายที่ผูกเหตุหรือ `ปน.`/`ปน.ถ.` ของทางเลี่ยงอิสระ). ตัวกรองคงแสดงทุกเส้นบนแผนที่ แต่เส้นที่ไม่ตรงลด opacity เหลือ 25% และมีป้ายล้างตัวกรอง เพื่อไม่ซ่อนข้อมูลความปลอดภัย
- การ fallback ของหน้าประชาชนต้องเรียกได้เฉพาะ `doh_get_public_system_data_display_rpc()`; หาก wrapper หรือ Edge ใช้ไม่ได้ต้องแสดง Error/Retry ห้าม fallback ไป `getSystemDataAction()` หรือ RPC ฝั่ง Admin
- คำอธิบายสัญลักษณ์แผนที่เริ่มแบบพับ; ไอคอนน้ำท่วมใช้สีพื้นตามสีเส้นและคลื่นสีขาวตรงกันทั้งแผนที่และทะเบียนแอดมิน; ทางเลี่ยงใช้สีตามเส้นจาก map style
- `/admin` ต้องเรียก `getSystemDataAction()` เพื่อให้เห็นรายการ inactive/Draft ที่ต้องเปิดกลับได้; หน้าประชาชนใช้ข้อมูล public เท่านั้น
- Modal ของ Admin ใช้ `useModalAccessibility`: Escape ปิดได้ทุกตำแหน่ง focus, Tab ถูกกักใน modal และเมื่อปิดต้องคืน focus เดิม
- ระหว่างแก้ vertex ของแนวเส้น ให้มีเฉพาะลูกศรของแนวร่างที่กำลังแก้; ห้ามวาดลูกศรตกแต่งของเส้นอื่นซ้ำระหว่างลาก
- ถอด dependency ที่ไม่ใช้แล้ว: `better-auth`, `flatpickr`, `pg`, `@types/pg`; ห้ามเพิ่มกลับหากไม่มี runtime import และเหตุผลชัดเจน

## ข้อควรระวังจากรอบส่งต่อ

> สำหรับกฎที่ใช้ซ้ำ ให้เริ่มจากดัชนี [AGENTS.md](../AGENTS.md) และเอกสารตามหัวข้อ ส่วนนี้อธิบายบริบท ไม่แทนกฎฉบับปัจจุบัน

- เว็บ production เป็น static export บน GitHub Pages. ห้ามเพิ่ม Server Action, API route, middleware หรือ server-only runtime
- คง `/admin` แบบไม่ต้องล็อกอินตามข้อกำหนดเจ้าของ; อย่าหยุดงานเพื่อถามเรื่องนี้ซ้ำ. ไม่ทำให้สิทธิ์หรือฐานข้อมูลอ่อนลงเพิ่มเติม
- SQL ใช้ migration ใหม่ที่ idempotent เท่านั้น. Production DB เป็น read-only สำหรับ AI เว้นแต่เจ้าของอนุมัติการเขียนชัดเจน
- ไม่เปลี่ยน Edge Function, secret, RLS, workflow CI/CD หรือ production data โดยไม่มีขอบเขตและแผนย้อนกลับที่ชัดเจน
- ห้ามเปลี่ยน accessible name, role, label หรือ placeholder ที่ E2E อ้างถึงโดยไม่แก้ test ใน commit เดียวกัน

## บันทึกจากรอบก่อนหน้า

> เป็นข้อมูลย้อนหลัง ไม่ใช่คำสั่งให้เริ่มงานหรือ deploy ใหม่ ให้ตรวจสถานะกับต้นทางก่อนนำไปใช้

- UPDATE-144 (2026-11-20): ปิด Roadmap 3.2 จาก source `origin/main` @ `ce105ab`; 4.2 แยก coverage ที่มีแล้วจาก flake/1280px/draft recovery และ regression ที่ยังรอ โดยยังไม่ได้รัน tests รอบนี้; พักงาน auth/login 4.3 ตามคำสั่งเจ้าของ

1. เก็บ Chrome Performance trace/Task Manager จากเครื่องเจ้าหน้าที่จริงเมื่อแก้เส้นที่มีปัญหา RAM/CPU; อย่าลด `MAX_VERTEX_HANDLES` หรือเพิ่ม Web Worker โดยไม่มี measurement (B-005, KI-012)
2. Apps Script outbox: ต้องยืนยันว่า Edge secret ชี้ไป URL `/exec` ของ Apps Script รุ่นมี idempotency แล้วจึง deploy Edge v18 ใหม่ (B-022)
3. OSRM สาธารณะไม่มี SLA (B-008); เพิ่ม Google Routes v2 (`computeRoutes`) และ Geocoding v4 proxy เป็น Tier 1 ใน Edge `hdms-api` แล้ว (เปิดใช้เมื่อตั้ง `GOOGLE_MAPS_API_KEY` ใน Supabase Edge Secrets; มิฉะนั้นตัดวงจรอัตโนมัติไป OSRM/Nominatim/local) และคง `server/routing-service.mjs` / Docker/OSRM local ไว้เป็นทางเลือก LAN ห้ามลบเป็น cleanup
4. ข้อจำกัด waypoint ของ Google Maps ยังมีอยู่ (B-013); `sampleWaypointsForGoogleMaps` อัปเกรดเป็นคัดจุดหักเลี้ยวสำคัญ (Douglas-Peucker ≤ 8 จุดเรียงตามเส้นทาง) และต้องคงการใช้ฟังก์ชันนี้เสมอ
5. ความสัมพันธ์ Flood Event ↔ Detour แบบหลายต่อหลาย: migration `20261117135032_event_detour_relationships.sql`, trigger `20261117192000_sync_flood_event_segments.sql` (`trg_doh_sync_flood_event_segment`), และ migration `20261118000100_event_detour_both_directions.sql` ถูก apply เข้า Supabase Production ครบถ้วนแล้ว (ปิด B-023 ใน `UPDATE-122`); Edge Function `hdms-api` v23 และหน้าเว็บ GitHub Pages ทำงานร่วมกันสมบูรณ์แล้ว.

## วิธีส่งงานร่วมกัน

- ทำงานบน branch จาก `origin/main` ใหม่, รัน `npm run check:deploy` และ E2E เฉพาะส่วนที่แก้
- สร้าง PR; รอ CI ผ่านก่อน merge. หลัง merge ใช้ [Playbooks P6](PLAYBOOKS.md#p6-deploy--ย้อนกลับ--ช่วงเกิดเหตุน้ำท่วม) ตรวจ Pages และรายงานหลักฐานตามขั้น
- ทุกงานอัปเดต `docs/archive/history/CHANGELOG.md`; อัปเดต `BACKLOG`/`KNOWN_ISSUES` เมื่อสถานะงานค้างหรือข้อจำกัดเปลี่ยน; ปรับไฟล์นี้เมื่อมีการเปลี่ยนกติกากลางหรือสถานะ deploy

## รูปแบบสรุปเมื่อส่งต่อ

- สิ่งที่เปลี่ยน: [สรุปหนึ่งบรรทัดต่อเรื่อง พร้อม PR หรือ commit]
- ตรวจแล้ว: [สิ่งที่ตรวจจริง พร้อมลิงก์ CI/deploy ถ้ามี]
- ข้อจำกัด: [สิ่งสำคัญที่ยังไม่ยืนยัน]
