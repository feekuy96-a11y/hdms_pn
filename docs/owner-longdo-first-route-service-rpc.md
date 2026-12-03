# Dedicated Longdo first sample: built-in service role variant (paused)

This alternative replaces the dedicated raw-login transport in #284. It does not alter existing
`net` ACL, legacy/shared Edge, native Sites source, managed actor proof or provider route contract.
The actual hosted database has inherited `net` USAGE granted to PUBLIC; don't pretend a new raw
login inherits no other access. This alternative avoids another login. It uses the Supabase
reserved service credential only in the dedicated Edge process, only inside the fixed
`hdms_consume_longdo_first_route_approval` call, after exact signed owner proof, entitlement,
imagery and approved coordinate version checks. It is never copied to Sites or the browser. This
is scoped **application code**, not a less-privileged global service role; if that blast radius
is not accepted, keep it disabled and use a separately isolated trusted backend.

The reference SQL provides a service-role-only PostgreSQL function with an invoker wrapper;
public/anon/authenticated can't execute, the private schema stays unexposed to the Data API,
no inherited ACL changes, no issue-approval grant, no data or secret provisioned. Confirm actual
host grants and native trusted actor provenance before deploying or approving any first slot.
No SQL here is an installed migration. The result is no-store and no provider geometry is saved.

## Entrance evidence, currently blocked

- Longdo's [approved highway office POI A10181338](https://map.longdo.com/p/A10181338)
  plus the [DOH directory](https://www.doh.go.th/storage/web-main/pdf/2026/11/0XqjoeO59iwqk5ASMiierggcopTqIyjtBg6pMAvq_20261109170344.pdf#page=198)
  corroborate the location and street address, but do not identify the exact drivable office exit.
- [Pattani Hospital contact](https://www.pattanihos.com/index.php?Itemid=103&id=133&option=com_content&view=article)
  and [official health directory](https://omhc.dmh.go.th/structure/%E0%B8%A3%E0%B8%B2%E0%B8%A2%E0%B8%8A%E0%B8%B7%E0%B9%88%E0%B8%AD%E0%B8%AA%E0%B8%96%E0%B8%B2%E0%B8%99%E0%B8%9A%E0%B8%B3%E0%B8%9A%E0%B8%B1%E0%B8%94%E0%B8%95%E0%B8%B2%E0%B8%A1%20%E0%B8%9E%E0%B8%A3%E0%B8%9A.%E0%B8%AA%E0%B8%B8%E0%B8%82%E0%B8%A0%E0%B8%B2%E0%B8%9E%E0%B8%88%E0%B8%B4%E0%B8%95.pdf#page=13)
  corroborate hospital identity and frontage address, not lane-specific entrance coordinates.
  No matching entrance-specific Longdo POI or authoritative coordinate was confirmed for either side.

Keep coordinate settings empty until the two actual gate points, directions and accessibility are
independently verified against sanctioned Longdo imagery and current authoritative site evidence.
A site-centre pin is not a valid gate. No provider routing or paid endpoint was called.

## Imagery and operator step

Use approved Longdo map imagery and attribution on the exact private Site origin; verify on
desktop/mobile that Longdo loaded, not OSM/Google/fallback. A native approved hosted Longdo
renderer or independently domain-restricted browser Maps JS key can supply imagery. Maps JS keys
are visible by design; if no approved display key/renderer is available, do not reuse the
private Routing credential. A distinct Site-generated server signer is paired through managed
owner ingress, no extra HDMS login.

Only after runtime, access, pins and imagery pass, the authorized operator enters their existing
Routing credential at **Supabase Dashboard → HDMS project → Edge Functions → Secrets** as
`HDMS_LONGDO_FIRST_ROUTE_KEY`. Do not send it in chat, repository or browser. The
`SUPABASE_SERVICE_ROLE_KEY` is the reserved per-project Edge binding, not another setting the
operator should copy. Enable after one explicit owner consent; run one forward preview, no
auto-retry, no save. Keep paused if any evidence is missing.

References: [provider REST skill](https://github.com/MetamediaTechnology/longdo-skills/tree/main/plugins/longdo-map-rest/skills/longdo-map-rest),
[Longdo terms](https://map.longdo.com/api/terms/), [Supabase production secrets](https://supabase.com/docs/guides/functions/secrets).
