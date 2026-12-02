import { test, expect } from "@playwright/test";
import { resolveDetourGoogleMapsNavigation, getUnifiedTrafficStatus, sampleWaypointsForGoogleMaps, validateChangedDetourManualNavigationLinks, writeDetourManualNavigationLinks } from "../../lib/detour-navigation";
import { getTrafficPresentation, resolveReportFreshness } from "../../lib/traffic-presentation";
import { DETAILED_TRAFFIC_STATUS_CONFIG } from "../../lib/flood-event-schema";
import { DetourRoute, FloodRoute } from "../../db/default-data";

test.describe("Phase 5.7: Google Maps Detour Navigation Architecture (5 Steps)", () => {
  const dummyFlood: FloodRoute = {
    id: "flood-closed-1",
    route_no: "418",
    section_name: "ตอนดอนยาง - ยะลา",
    km_start: "10+000",
    km_end: "10+500",
    lat_start: 6.85,
    lon_start: 101.25,
    lat_end: 6.855,
    lon_end: 101.255,
    coordinates_json: [[101.25, 6.85], [101.255, 6.855]],
    water_level_cm: 65,
    traffic_status: "CLOSED",
    latest_photo_url: "",
    is_active: true,
    updated_at: new Date().toISOString(),
  };

  test("Step 1: Uses a recorded URL only when its ordered anchors match", () => {
    const detourWithApprovedUrl: DetourRoute = {
      id: "detour-1",
      direction_mode: "TWO_WAY",
      flood_id_ref: null,
      route_name: "ทางเลี่ยงดอนยาง",
      lat_start: 6.84,
      lon_start: 101.23,
      lat_end: 6.87,
      lon_end: 101.28,
      coordinates_json: [[101.23, 6.84], [101.28, 6.87]],
      description: "ทางเลี่ยงแนะนำ",
      is_active: true,
      updated_at: new Date().toISOString(),
      detour_meta: {
        google_maps_url_forward: "https://www.google.com/maps/dir/?api=1&origin=6.84%2C101.23&destination=6.87%2C101.28&travelmode=driving",
      },
    };

    const result = resolveDetourGoogleMapsNavigation(detourWithApprovedUrl, "FORWARD");
    expect(result.isValid).toBe(true);
    expect(result.source).toBe("APPROVED_URL");
    expect(result.url).toBe("https://www.google.com/maps/dir/?api=1&origin=6.84%2C101.23&destination=6.87%2C101.28&travelmode=driving");
  });

  test("manual links stay independent per direction, clearing removes aliases and restores automatic only for that trip", () => {
    const forward = "https://www.google.com/maps/dir/?api=1&origin=6.84%2C101.23&destination=6.87%2C101.28&waypoints=6.85%2C101.25";
    const reverse = "https://www.google.com/maps/dir/?api=1&origin=6.87,101.28&destination=6.84,101.23&waypoints=6.855,101.251";
    const route: DetourRoute = {
      id: "detour-manual-contract", direction_mode: "TWO_WAY", flood_id_ref: null,
      route_name: "ทางเลี่ยงทดสอบลิงก์", lat_start: 6.84, lon_start: 101.23,
      lat_end: 6.87, lon_end: 101.28,
      coordinates_json: [[101.23, 6.84], [101.252, 6.857], [101.28, 6.87]],
      is_active: true, updated_at: "2026-12-02T00:00:00Z", description: "",
      detour_meta: { road_condition: "normal" },
    };
    const meta = route.detour_meta!;
    expect(validateChangedDetourManualNavigationLinks(route, undefined, forward, reverse)).toBeNull();
    writeDetourManualNavigationLinks(meta, forward, reverse);
    expect(resolveDetourGoogleMapsNavigation(route, "FORWARD").url).toBe(forward);
    expect(resolveDetourGoogleMapsNavigation(route, "REVERSE").url).toBe(reverse);
    expect(resolveDetourGoogleMapsNavigation({ ...route, direction_mode: "FORWARD_ONLY" }, "REVERSE").url).toBeNull();
    writeDetourManualNavigationLinks(meta, "  ", reverse);
    expect(meta).not.toHaveProperty("google_maps_url");
    expect(resolveDetourGoogleMapsNavigation(route, "FORWARD").source).toBe("GENERATED_WAYPOINTS");
    expect(resolveDetourGoogleMapsNavigation(route, "REVERSE").url).toBe(reverse);
    writeDetourManualNavigationLinks(meta, forward, " ");
    expect(resolveDetourGoogleMapsNavigation(route, "FORWARD").url).toBe(forward);
    expect(resolveDetourGoogleMapsNavigation(route, "REVERSE").source).toBe("GENERATED_WAYPOINTS");
    writeDetourManualNavigationLinks(meta, "", "");
    expect(meta).toEqual({ road_condition: "normal" });
    for (const direction of ["FORWARD", "REVERSE"] as const) {
      expect(resolveDetourGoogleMapsNavigation(route, direction).source).toBe("GENERATED_WAYPOINTS");
    }
    expect(resolveDetourGoogleMapsNavigation({
      ...route, detour_meta: { google_maps_url_forward: " ", google_maps_url: forward },
    }, "FORWARD").source).toBe("GENERATED_WAYPOINTS");
    expect(validateChangedDetourManualNavigationLinks(route, undefined, "https://maps.app.goo.gl/opaque", reverse)).toContain("ขาไป (A → B)");
    expect(validateChangedDetourManualNavigationLinks(
      route, { google_maps_url: "https://maps.app.goo.gl/opaque" }, "https://maps.app.goo.gl/opaque", reverse,
    )).toBeNull();
    expect(validateChangedDetourManualNavigationLinks(route, undefined, forward, forward)).toContain("ขากลับ (B → A)");
    expect(validateChangedDetourManualNavigationLinks({ ...route, direction_mode: "FORWARD_ONLY" }, undefined, forward, reverse)).toContain("ไม่ได้เปิดใช้งาน");
  });

  test("legacy map pins drive generated and attached links independently in both directions", () => {
    const route: DetourRoute = {
      id: "detour-legacy-map-pins",
      direction_mode: "TWO_WAY",
      flood_id_ref: null,
      route_name: "ทางเลี่ยงเก่าทดสอบหมุดแผนที่",
      lat_start: 0, lon_start: 101.98, lat_end: 6.99, lon_end: 0,
      coordinates_json: [[101.23, 6.84], [101.252, 6.852], [101.28, 6.87]],
      is_active: true, updated_at: "2026-12-02T00:00:00Z", description: "",
      detour_meta: { start_point_photo: { lat: 6.842, lon: 101.232 } },
    };
    const forwardURL = "https://www.google.com/maps/dir/?destination=6.87%2C101.28&api=1&origin=6.842,101.232&waypoints=6.852%2C101.252&travelmode=driving";
    const reverseURL = "https://www.google.com/maps/dir/?origin=6.87%2C101.28&destination=6.842,101.232&api=1&waypoints=6.852,101.252&travelmode=driving";
    expect(validateChangedDetourManualNavigationLinks(route, undefined, forwardURL, reverseURL)).toBeNull();
    expect(validateChangedDetourManualNavigationLinks(route, undefined, forwardURL, forwardURL)).toContain("ขากลับ (B → A)");
    for (const [direction, origin, destination] of [
      ["FORWARD", [6.842, 101.232], [6.87, 101.28]],
      ["REVERSE", [6.87, 101.28], [6.842, 101.232]],
    ] as const) {
      const result = resolveDetourGoogleMapsNavigation(route, direction);
      expect(result).toMatchObject({ source: "GENERATED_WAYPOINTS", origin, destination });
      const query = new URL(result.url!).searchParams;
      expect(query.get("origin")).toBe(origin.join(","));
      expect(query.get("destination")).toBe(destination.join(","));
      expect(query.get("waypoints")).toBe("6.852,101.252");
    }
    route.detour_meta!.google_maps_url_forward = forwardURL;
    expect(resolveDetourGoogleMapsNavigation(route, "FORWARD")).toMatchObject({ source: "APPROVED_URL", url: forwardURL });
    expect(resolveDetourGoogleMapsNavigation(route, "REVERSE")).toMatchObject({ source: "GENERATED_WAYPOINTS" });
    route.detour_meta!.google_maps_url_reverse = reverseURL;
    expect(resolveDetourGoogleMapsNavigation(route, "REVERSE")).toMatchObject({ source: "APPROVED_URL", url: reverseURL });
    expect(resolveDetourGoogleMapsNavigation(route, "FORWARD", [dummyFlood])).toMatchObject({ isValid: false, url: null });
    expect(resolveDetourGoogleMapsNavigation(route, "REVERSE", [dummyFlood])).toMatchObject({ isValid: false, url: null });
  });

  test("legacy fallback stays behind saved top-level pins and Thailand navigation bounds", () => {
    const route: DetourRoute = {
      id: "detour-pin-precedence", direction_mode: "TWO_WAY", flood_id_ref: null,
      route_name: "แนวทดสอบลำดับพิกัด", description: "", is_active: true,
      updated_at: "2026-12-02T00:00:00Z",
      lat_start: 6.844, lon_start: 101.234, lat_end: 0, lon_end: 0,
      coordinates_json: [[101.23, 6.84], [101.28, 6.87]],
      detour_meta: {
        start_point_photo: { lat: 6.842, lon: 101.232 },
        end_point_photo: { lat: 47.5, lon: 10.5 },
      },
    };
    expect(resolveDetourGoogleMapsNavigation(route, "FORWARD")).toMatchObject({ isValid: false, url: null });
    route.detour_meta!.end_point_photo = { lat: 0, lon: 0 };
    expect(resolveDetourGoogleMapsNavigation(route, "FORWARD")).toMatchObject({
      source: "GENERATED_WAYPOINTS", origin: [6.844, 101.234], destination: [6.87, 101.28],
    });
    route.detour_meta!.carriageway_type = "DUAL_CARRIAGEWAY";
    expect(resolveDetourGoogleMapsNavigation(route, "REVERSE")).toMatchObject({
      isValid: false, url: null, warning: expect.stringContaining("ยังไม่มีแนวเส้นขากลับ"),
    });
  });

  test("rejects opaque or reversed stored links, maintains divided return coordinates, and blocks identical pins", () => {
    const route: DetourRoute = {
      id: "detour-verified-anchors",
      direction_mode: "TWO_WAY",
      flood_id_ref: null,
      route_name: "ทางเลี่ยงบันทึกจุดแยกขา",
      lat_start: 6.84, lon_start: 101.23,
      lat_end: 6.87, lon_end: 101.28,
      coordinates_json: [[101.23, 6.84], [101.255, 6.855], [101.28, 6.87]],
      reverse_coordinates_json: [[101.2804, 6.8702], [101.2554, 6.8552], [101.2304, 6.8402]],
      description: "ทางเลี่ยงแนะนำ", is_active: true, updated_at: new Date().toISOString(),
    };
    for (const bad of [
      "https://maps.app.goo.gl/opaqueReverse",
      "https://www.google.com/maps/dir/?api=1&origin=6.84,101.23&destination=6.87,101.28",
      "https://www.google.com/maps/dir/?api=1&origin=6.8702,101.2804&destination=6.8402,101.2304&destination_place_id=PLACE",
    ]) {
      const result = resolveDetourGoogleMapsNavigation(
        { ...route, detour_meta: { google_maps_url_reverse: bad } }, "REVERSE");
      expect(result.source).toBe("GENERATED_WAYPOINTS");
      expect(result.origin).toEqual([6.8702, 101.2804]);
      expect(result.destination).toEqual([6.8402, 101.2304]);
      expect(new URL(result.url!).searchParams.get("waypoints")).toBe("6.8552,101.2554");
    }
    for (const separate of [{ carriageway_type: "ASYMMETRIC_DETOUR" },
      { carriageway_type: "DUAL_CARRIAGEWAY" }, { is_asymmetric: true }]) {
      const missing = { ...route, reverse_coordinates_json: undefined,
        detour_meta: { ...separate, google_maps_url_reverse: "https://maps.app.goo.gl/unproved" } };
      expect(resolveDetourGoogleMapsNavigation(missing, "REVERSE")).toMatchObject({
        url: null, isValid: false, warning: expect.stringContaining("ยังไม่มีแนวเส้นขากลับ"),
      });
      expect(resolveDetourGoogleMapsNavigation(missing, "FORWARD")).toMatchObject({ isValid: true });
    }
    const identical = { ...route, lat_end: route.lat_start, lon_end: route.lon_start,
      detour_meta: { google_maps_url_forward: "https://maps.app.goo.gl/opaqueForward" } };
    expect(resolveDetourGoogleMapsNavigation(identical, "FORWARD")).toMatchObject({
      url: null, isValid: false, source: "UNVERIFIED", warning: expect.stringContaining("ซ้ำกัน"),
    });
  });

  test("Step 2 & 4: Blocks detour and warns when route conflicts with closed flood", () => {
    const detourThroughFlood: DetourRoute = {
      id: "detour-bad",
      direction_mode: "TWO_WAY",
      flood_id_ref: null,
      route_name: "ทางเลี่ยงตัดผ่านน้ำท่วม",
      lat_start: 6.84,
      lon_start: 101.24,
      lat_end: 6.86,
      lon_end: 101.26,
      // แนวเส้นวิ่งผ่านพิกัดของ flood-closed-1 พอดี
      coordinates_json: [
        [101.24, 6.84],
        [101.252, 6.852],
        [101.26, 6.86],
      ],
      description: "อันตราย",
      is_active: true,
      updated_at: new Date().toISOString(),
    };

    const result = resolveDetourGoogleMapsNavigation(detourThroughFlood, "FORWARD", [dummyFlood]);
    expect(result.isValid).toBe(false);
    expect(result.source).toBe("UNVERIFIED");
    expect(result.url).toBeNull();
    expect(result.warning).toContain("ปิดการจราจร");
    for (const emptyReverse of [[], "[]"] as const) {
      const reverse = resolveDetourGoogleMapsNavigation({
        ...detourThroughFlood, reverse_coordinates_json: typeof emptyReverse === "string" ? emptyReverse : [],
        detour_meta: { carriageway_type: "SINGLE_CENTERLINE" },
      }, "REVERSE", [dummyFlood]);
      expect(reverse).toMatchObject({ url: null, isValid: false, warning: expect.stringContaining("ปิดการจราจร") });
    }
  });

  test("Step 3: Constructs correct A -> B URL with origin, destination, and waypoints", () => {
    const safeDetour: DetourRoute = {
      id: "detour-safe",
      direction_mode: "TWO_WAY",
      flood_id_ref: null,
      route_name: "ทางเลี่ยงปลอดภัย",
      lat_start: 6.84,
      lon_start: 101.22,
      lat_end: 6.88,
      lon_end: 101.29,
      coordinates_json: [
        [101.22, 6.84],
        [101.24, 6.85],
        [101.26, 6.86],
        [101.27, 6.87],
        [101.29, 6.88],
      ],
      description: "ปลอดภัย",
      is_active: true,
      updated_at: new Date().toISOString(),
    };

    const forwardNav = resolveDetourGoogleMapsNavigation(safeDetour, "FORWARD", [dummyFlood]);
    expect(forwardNav.isValid).toBe(true);
    expect(forwardNav.source).toBe("GENERATED_WAYPOINTS");
    expect(forwardNav.url).toContain("origin=6.84,101.22");
    expect(forwardNav.url).toContain("destination=6.88,101.29");
    expect(forwardNav.url).toContain("waypoints=");
    expect(forwardNav.url).toContain("travelmode=driving");
  });

  for (const [direction, start, end] of [
    ["FORWARD", "6.84,101.22", "6.88,101.29"],
    ["REVERSE", "6.88,101.29", "6.84,101.22"],
  ] as const) {
    test(`Step 3: Sets the start and end coordinates for ${direction === "FORWARD" ? "A → B" : "B → A"}`, () => {
      const safeDetour: DetourRoute = {
        id: "detour-safe-rev",
        flood_id_ref: null,
        route_name: "ทางเลี่ยงไปกลับ",
        lat_start: 6.84,
        lon_start: 101.22,
        lat_end: 6.88,
        lon_end: 101.29,
        coordinates_json: [
          [101.22, 6.84],
          [101.25, 6.86],
          [101.29, 6.88],
        ],
        description: "ทางเลี่ยง",
        is_active: true,
        updated_at: new Date().toISOString(),
        direction_mode: "TWO_WAY",
      };

      const nav = resolveDetourGoogleMapsNavigation(safeDetour, direction, []);
      expect(nav.isValid).toBe(true);
      expect(nav.source).toBe("GENERATED_WAYPOINTS");
      const params = new URL(nav.url!).searchParams;
      expect(params.get("origin")).toBe(start);
      expect(params.get("destination")).toBe(end);
    });
  }

  test("Waypoint sampling respects the <= 8 waypoints limit", () => {
    const manyCoords: [number, number][] = [];
    for (let i = 0; i < 50; i++) {
      manyCoords.push([101.0 + i * 0.01, 6.0 + i * 0.01]);
    }
    const sampled = sampleWaypointsForGoogleMaps(manyCoords, 8);
    expect(sampled.length).toBeLessThanOrEqual(8);
  });
});

test.describe("Phase 5.1: Unified Traffic Status Presentation (5 Statuses + Pending)", () => {
  test("uses the same high warning accent in filters and map status presentation, distinct from one lane", () => {
    const warning = getTrafficPresentation("WARNING", 35, "CAUTION");
    expect(warning.hex).toBe(DETAILED_TRAFFIC_STATUS_CONFIG.CAUTION.hex);
    expect(warning.hex).toBe(DETAILED_TRAFFIC_STATUS_CONFIG.NO_SMALL_VEHICLES.hex);
    expect(warning.hex).not.toBe(DETAILED_TRAFFIC_STATUS_CONFIG.ONE_LANE.hex);
  });

  test("recognizes exact freshness boundaries and never labels missing or future data as fresh", () => {
    const now = Date.parse("2026-11-26T06:00:00Z");
    const at = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
    expect(resolveReportFreshness(at(2), now)).toBe("fresh");
    expect(resolveReportFreshness(at(2.01), now)).toBe("aging");
    expect(resolveReportFreshness(at(6), now)).toBe("aging");
    expect(resolveReportFreshness(at(6.01), now)).toBe("stale");
    expect(resolveReportFreshness(undefined, now)).toBe("unknown");
    expect(resolveReportFreshness("invalid", now)).toBe("unknown");
    expect(resolveReportFreshness(at(-1), now)).toBe("unknown");
  });
  test("Accurately differentiates 5 traffic statuses", () => {
    const sClosed = getUnifiedTrafficStatus("CLOSED", 70);
    expect(sClosed.color).toBe("red");
    expect(sClosed.icon).toBe("⛔");
    expect(sClosed.label).toBe("ผ่านไม่ได้");

    const sWarning = getUnifiedTrafficStatus("WARNING", 35);
    expect(sWarning.color).toBe("orange");
    expect(sWarning.icon).toBe("⚠️");
    expect(sWarning.label).toBe("รถเล็กไม่สามารถผ่านได้");

    const sOneLane = getUnifiedTrafficStatus("ONE_LANE", 20);
    expect(sOneLane.color).toBe("amber");
    expect(sOneLane.icon).toBe("↔️");
    expect(sOneLane.label).toBe("รถเล็กผ่านได้ ๑ ช่องทาง");

    const sLightVehicles = getUnifiedTrafficStatus("LIGHT_VEHICLES_ONLY", 15);
    expect(sLightVehicles.color).toBe("sky");
    expect(sLightVehicles.icon).toBe("🚗");
    expect(sLightVehicles.label).toBe("รถทุกชนิดผ่านได้แต่ไม่สะดวก");

    const sPassable = getUnifiedTrafficStatus("PASSABLE", 0);
    expect(sPassable.color).toBe("emerald");
    expect(sPassable.icon).toBe("✅");
    expect(sPassable.label).toBe("ผ่านได้ปกติ");

    const sPending = getUnifiedTrafficStatus("PENDING_VERIFICATION", 0);
    expect(sPending.color).toBe("slate");
    expect(sPending.icon).toBe("⏳");
    expect(sPending.label).toBe("รอตรวจสอบสถานะ");

    const sUnknown = getUnifiedTrafficStatus("UNRECOGNIZED_STATUS", 0);
    expect(sUnknown.key).toBe("PENDING_VERIFICATION");
    expect(sUnknown.label).toBe("รอตรวจสอบสถานะ");
  });
});
