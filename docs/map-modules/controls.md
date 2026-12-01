# เครื่องมือแผนที่และเลเยอร์

- [MapLegendOverlay](../../components/map/MapLegendOverlay.tsx): ปุ่มบนแผนที่ แผงเลเยอร์ คำอธิบายสัญลักษณ์ และการเปิด/ปิดแผงจากคีย์บอร์ด
- [LongdoGisMap](../../components/map/LongdoGisMap.tsx): เชื่อมซูม กล้อง ตำแหน่ง และเลเยอร์ของ Leaflet; [useAdministrativeBoundaries](../../components/map/useAdministrativeBoundaries.ts) โหลดและวาดขอบเขตการปกครอง
- คุมหน้าตาแถบด้วย [CSS กลาง](../../app/hdms-map-controls.css) และโทเค็นธีม ไม่ทำสำเนาพิกัด padding ของปุ่มในสองหน้า
- หน้าแอดมินส่ง `sidePaneControl` และจัดการปุ่มกลับไปกรอกฟอร์มในหน้าเดิม; ปุ่มนี้ไม่ใช่ปุ่มแผนที่กลาง แผนที่ฐานไม่ถูกทำให้มืดตามธีม และขอบเขตการปกครองไม่รับคลิกแทนหมุด

```sh
npm run test:e2e:local -- --reuse-build tests/e2e/shared-map-visual-parity.spec.ts tests/e2e/map-legend-clarity.spec.ts tests/e2e/admin-boundaries.spec.ts
```

### ค้นหาสถานที่และชื่อพื้นที่ (Public)
- เปิดด้วยค่า build `NEXT_PUBLIC_HDMS_LONGDO_PLACES_KEY` เฉพาะคีย์แบบเบราว์เซอร์ที่อนุญาตโดเมนจริง คีย์ถูกส่งให้เบราว์เซอร์ในการ build จึงต้องจำกัดโดเมนที่ผู้ให้บริการ ไม่ใส่คีย์ในซอร์ส และแสดงเครื่องมือเฉพาะแผนที่ฐาน Longdo ตามเงื่อนไขผู้ให้บริการ ไม่กระทบตัวกรองรายการสายทาง
- ส่งชื่อเมื่อกดค้นหา และส่งพิกัดเฉพาะตอนเลือกเองหรือเลือกกึ่งกลางแผนที่ ไม่ใช้ GPS อัตโนมัติ ไม่บันทึกข้อมูล ไม่เปลี่ยนสถานะจราจร
