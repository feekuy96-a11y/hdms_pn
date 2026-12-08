# Roadnet A/B preview: trusted input bridge

This branch is a fixture-backed rehearsal, **not an active website feature**. It makes no API calls, writes, or permission changes. The flat Roadnet CSV provides lane counts; it does not prove physical side, geometry, or a divider.

Run from the repository root on Node 24:

```sh
node --test tools/roadnet-registry/pavement-{piece-preview,pin-source}.candidate.test.mjs
```

Call `previewRoadnetPinnedSide({ pavementBytes, registryPiece, approval, selection, features })` only behind the existing intentional A/B calculation action and a trusted inventory reader:

- `pavementBytes`: exact Roadnet pavement CSV bytes. The production parser checks file structure, exact source interval, and counts. CSV rows do not gain side or geometry by inference.
- `registryPiece`: recorded district, highway, control and range with exact integer millimetres. Preserve literal codes, including leading zeros.
- `approval`: independently reviewed and versioned source for the exact pavement row, physical carriageways, and confirmed arrangement, with `piece` key and `structure` of `UNDIVIDED` or `DIVIDED`. Boolean markers used by the prototype are inputs; **they are not authorization and cannot be accepted from the browser as proof**.
- `features`: verified, distinct lines, with explicit physical side, canonical feature ID/revision, exact official endpoint anchors encoded as first/last vertices, recorded traffic direction, and vertex order relative to increasing Km. Do not label physical side from an A→B/B→A string or nearest location.
- `selection`: exact selected piece, side, feature ID/revision, travel direction, and A/B pins as WGS84 `[lon, lat]`. Each pin must be within 3 m of the expected official endpoint. The returned public-safe GeoJSON uses only the original authoritative geometry. Interior Km points without official anchors are not supported.

Only results with `status: "preview"` may render a temporary new calculation; preserve independent prior approved lines on any rejection. No fallback to the existing nearest-line RPC. Authoritative features and approval must come from the same revision. A successful preview does not authorize a write.
