# Roadnet registry: approved reads and scoped editing

This is a disposable verification slice, not the production contract. Nothing wires into Next.js routes, the legacy layer writer, network geometry, or Supabase.

## Read first

- Expose a dedicated server read surface, not a browser-side filter over raw rows. Project only approved route and section codes, official titles, and metre chainage endpoints. Missing, unknown, or non-approved source status must not qualify. Whitelist any future geometry only after checking source rights, canonical section ID and direction; omit notes, ROW evidence, source import details, personal data, and credentials. Public responses must not share a cache key or response shape with editorial data.
- Keep tables/grants private. Verify exact effective Postgres grants, exposed schemas and security settings before choosing the implementation. Use the smallest public read RPC or projection view that can show approved fields without making base tables reachable. If a view is used, verify row and column boundaries under the actual anonymous role rather than assuming RLS applies to its owner. See [Supabase Data API security](https://supabase.com/docs/guides/api/securing-your-api).
- Map contract is still unconfirmed: match owner + canonical road code + section code and approved source geometry; no fallback to nearest segment or arbitrary geometry. Use the existing map viewport if later approved. No new provider calls or updates to `doh_highway_layers` for this slice.

## Separate future edit link

- Do not start a real mutation endpoint until the official network and owner mapping, field/lifecycle rules, one authorized route + section + dataset, exact fields, server deployment permissions and source/CSV rights are proven. Do not reuse the Focus or photo invite.
- Intend a dedicated, revocable, short-lived opt-in link scoped on the server to exact section, dataset, action and allowed fields. Keep only a hash at rest and the raw link credential off logs, request URLs, storage and referrers. Treat UI filters as selectors, not permission.
- Dedicated server authorization before reading editorial context or accepting changes. Validate shape and field names on the server; verify active scope, current revision and expiry/revocation in the same transaction as a conditional write. Use server-side validation and a restricted database role/RPC, not direct client table grants or existing broad layer service-role writer. No public publication or approval privilege in the link.
- Deliberately defer production Edge endpoints, SQL grants/migrations, issuance and real writes. Before any rollout: test anonymous approved-only reads, unauthenticated mutations denied, exact scope allowed, wrong route/section/fields/action denied, expiry/revocation denied, concurrent stale submission rejected without independent edits changing, public approval remains separate, and zero changes to the operational registry, flood, detour or GIS layer paths.

## Evidence in this draft

The browser fixture loads a same-origin anonymous GET intercepted by Playwright. The runner projects pre-approved synthetic rows before delivery and checks private/unapproved sentinel values are absent from both response and browser bundle. It tests no session cookie/bearer and permits no mutation requests. This does not verify a deployed endpoint, Supabase permissions, real data, import, map, or security of production infrastructure.
