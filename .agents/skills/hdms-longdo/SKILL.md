---
name: hdms-longdo
description: Use when working on Longdo in HDMS, including map layers or slow switching, Routing/GeoJSON and detour A/B, place search, reverse geocoding, or Longdo key, quota, domain and server permissions.
---

# Longdo in HDMS

Use this with [Ponytail](../ponytail/SKILL.md) and [repo rules](../../../AGENTS.md). Pick the matching row; don't load all provider skills.

| Work | Read first | Start in HDMS |
| --- | --- | --- |
| Visible map, layers, markers, or switching | [longdo-map-js](https://map.longdo.com/docs/ai/skill-reference/longdo-map-js) | [GIS code map](../../../docs/CODEBASE_MAP.md#quick-route) |
| Route comparison, turn guidance, search, or reverse geocoding | [longdo-map-rest](https://map.longdo.com/docs/ai/skill-reference/longdo-map-rest) | [Detour comparison](../../../docs/map-modules/detour-longdo-comparison.md) and [code router](../../../docs/CODEBASE_MAP.md#quick-route) |

## Check before changing or calling Longdo

- **Map:** Reuse the existing renderer. Fetch Longdo only after the existing explicit user action. Keep overlays and the fallback map working.
- **REST:** Read the exact endpoint contract under [Longdo REST](https://map.longdo.com/docs/rest). Use `{ lon, lat }` in WGS84. For the HDMS server receiver, keep its credential server-side and out of the browser bundle, chat and logs. Never infer server Routing rights from a working browser map or a successful mock.
- **Routing:** Check the existing key's allowance for the intended server, service, quota and display under [Longdo terms](https://map.longdo.com/api/terms/). Review only the applicable release evidence and the receiver's configuration without exposing secrets or asking for the same key again. Keep verification, signed owner access and one-use approval intact. Missing entitlement, deployment, or verified entrance pins are distinct blockers.
- **Route data:** Treat A→B and B→A separately; do not reverse one result to invent the other. Preview on authorized imagery; do not save over, publish, or render Longdo results on another provider's map without applicable permission.
- **Evidence:** Use mocked provider calls first and keep required CI. Distinguish display, mock, deployed-but-disabled, and authorized real Routing. Report whether a live call was actually made.

[Longdo guide to project-scoped AI skills](https://map.longdo.com/docs/ai/getting-started). For an agent that doesn't discover this file, open it through the link in AGENTS.md.
