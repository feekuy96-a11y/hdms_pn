import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const root = process.argv[2];
const exact = "9ce40c757f35d9807c6ded2818003543e6ac5dda";
if (!root || execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim() !== exact) {
  throw Error("requires exact #285 protected receiver source");
}
function edit(path, replacements) {
  path = join(root, path);
  let source = readFileSync(path, "utf8");
  for (const [before, after] of replacements) {
    if (source.split(before).length !== 2) throw Error("drift at " + path + ": " + before.slice(0, 55));
    source = source.replace(before, after);
  }
  writeFileSync(path, source);
}
const moduleRoot = "supabase/functions/hdms-split-detour-drafts/";
edit(moduleRoot + "contract.ts", [
  ["direction: Direction; expectedRevision: number;", "direction: Direction; expectedDirectionRevision: number;"],
  ['["action","detourId","expectedRevision","operationId","direction","details"]', '["action","detourId","expectedDirectionRevision","operationId","direction","details"]'],
  ["expectedRevision:boundedInt(p.expectedRevision,1,2147483646),\n        operationId:string(p.operationId,operationPattern), details:parseDirectionDetails", "expectedDirectionRevision:boundedInt(p.expectedDirectionRevision,0,2147483646),\n        operationId:string(p.operationId,operationPattern), details:parseDirectionDetails"],
]);
edit(moduleRoot + "handler.ts", [
  ['type Draft = { detourId:string; revision:number;', 'type Draft = { detourId:string; revision:number; directionRevisions:{ab:number;ba:number};'],
  ["revision:row.revision,shared:row.shared,details:Object.fromEntries(directions)", "revision:row.revision,directionRevisions:row.directionRevisions,shared:row.shared,details:Object.fromEntries(directions)"],
  ['p_expected:"expectedRevision" in input ? input.expectedRevision : undefined', 'p_expected:input.action === "saveDraftDirection" ? input.expectedDirectionRevision : "expectedRevision" in input ? input.expectedRevision : undefined'],
  ['if (current.revision !== input.expectedRevision)', 'if (current.directionRevisions?.[input.direction] !== input.expectedDirectionRevision)'],
]);
edit("supabase/migrations/20261202142600_private_split_detour_rpc.sql", [
  ['create or replace function hdms_private.split_detour_header', `ALTER TABLE hdms_private.split_detour_directions
  ADD COLUMN direction_revision integer NOT NULL DEFAULT 1 CHECK (direction_revision > 0);
create or replace function hdms_private.split_detour_header`],
  ["  ),'{}'::jsonb))\n  from hdms_private.split_detour_drafts", `  ),'{}'::jsonb), 'directionRevisions', jsonb_build_object(
    'ab',coalesce((select s.direction_revision from hdms_private.split_detour_directions s where s.detour_id=d.id and s.direction='ab'),0),
    'ba',coalesce((select s.direction_revision from hdms_private.split_detour_directions s where s.detour_id=d.id and s.direction='ba'),0)
  ))
  from hdms_private.split_detour_drafts`],
  ["    if p_expected is null or existing.revision <> p_expected or existing.revision >= 2147483647 then", `    if p_expected is null or existing.revision >= 2147483647 or
       (p_action = 'updateDraftShared' and existing.revision <> p_expected) then`],
  [`      insert into hdms_private.split_detour_directions(detour_id,direction,road_side,details)
        values (out_id,p_direction,chosen_side,p_payload - 'roadSide')
        on conflict (detour_id,direction) do update set road_side=excluded.road_side,details=excluded.details;`, `      if p_expected < 0 or p_expected >= 2147483647 then
        return jsonb_build_object('error','invalid');
      end if;
      if p_expected = 0 then
        insert into hdms_private.split_detour_directions(detour_id,direction,road_side,details,direction_revision)
          values (out_id,p_direction,chosen_side,p_payload - 'roadSide',1)
          on conflict (detour_id,direction) do nothing;
      else
        update hdms_private.split_detour_directions
        set road_side=chosen_side, details=p_payload - 'roadSide', direction_revision=direction_revision+1
        where detour_id=out_id and direction=p_direction and direction_revision=p_expected;
      end if;
      if not found then return jsonb_build_object('error','conflict'); end if;`],
  [`grant execute on function public.doh_staff_split_detour_draft(text,text,integer,uuid,text,jsonb,text,integer)
  to service_role;`, `-- Only the owner actor wrapper is callable by the service role.
revoke all on function public.doh_staff_split_detour_draft(text,text,integer,uuid,text,jsonb,text,integer)
  from service_role;`],
]);
