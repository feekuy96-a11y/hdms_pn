# HDMS-PN CityPulse Admin migration contract
## Authority and scope
The approved visual reference is CityPulse Pattani Flood Status, deployed-source commit `17955b26146c93448909be895e595f669a09755a` in `feekuy96-a11y/city-pulse-noona-netlify`. HDMS-PN existing code, workflows and data contracts remain functional authority. Neither appearance nor mock data is a substitute for live functional acceptance. Public access remains free without adding login/device/owner binding; existing backend protections and private data boundaries remain untouched in shell work.
## Approved layout
Desktop: left full-height collapsible navigation, shared GIS map at top of right workspace, accessible resizable data panel below (forms, tables, details). Mobile: existing form/map flow, same tools and selected data, no duplicate navigation or stacked overlays. CityPulse color and glass shell may evolve but text/forms must remain legible and operational status semantics are preserved. Never replace the existing map engine or backend solely for appearance.
## Preservation matrix (shell stage)
| Existing ID | Source component | Preservation check |
|---|---|---|
| map (default) | MapManagementTab | Pick A/B and both directions, vertex editing, guard unsaved flood draft, save/return |
| incidents | IncidentRegistryTab | Filter, add/edit, preserve registry focus/scroll on editor return |
| detours | DetourManagementTab | Edit/add existing detour, focus map, directional geometry |
| routes | GisDataImportTab | Full geometry request, import/preview/validate/edit |
| style | LineStylingTab | Shared line styling and map feedback |
| jobs | ExternalJobsTab | Existing external job actions; no new provider use |
| system | SystemSettingsTab | Office/contact/settings, map-pick and refresh |
| projects | GovernorProjectsTab | Existing hidden gate; do not expose without owner change |
| shared | SharedOperationalMap | One existing map instance, layer selectors, search, selection, focus/exit, overlays and popup behavior |
## Module boundaries
AdminConsole retains its tab state and handlers; the existing map renders through its slot, with page-level state and callbacks unchanged. The initial stage adds only adaptive layout and scoped shell styling. Continue design-token, shared component and visual parity work in distinct bounded stages; reuse current shared modules and data adapters.
## QA gate
Existing HDMS tests remain in force. The former desktop horizontal pane width regression from #439 is intentionally updated to the adopted vertical data-pane interaction; preserve the mobile full-width and restored-state guarantees. Test keyboard/pointer, 1440/1280/1024 desktop and 1023/390/320 mobile, short viewport, map control reachability, collapse, form/map return, one map instance, layout-induced zero extra writes. Compare existing and new app against the same synthetic fixtures for map data and all impacted create/edit/save/cancel flows; no production test data until authorized release and exact fixture cleanup plan.
## Release separation
Initial branch based on #439 exact head `9cf0c8d0f2c137f8ae44f2708eba4dac89776f9d` (CI green). Do not overwrite or independently merge overlapping app/admin/page.tsx patches. Central QA verifies scope then integrated candidate; no production changes until release gate. Main triggers Pages deployment. Keep source, isolated QA, exact-head CI, deployment, and real verification as distinct evidence levels.
