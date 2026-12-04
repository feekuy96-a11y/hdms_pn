// SQL uses the exact inert #279 table; this module creates no permission or endpoint.
const eligible = `
select d.id, d.direction_mode, d.geometry_revision, d.description,
       case when $2='FORWARD' then d.coordinates_json else d.reverse_coordinates_json end as explicit_line
from public.doh_detour_routes d
where d.id=$1 and d.is_active and d.deleted_at is null
  and (($2='FORWARD' and d.direction_mode in ('TWO_WAY','FORWARD_ONLY')) OR
       ($2='REVERSE' and d.direction_mode in ('TWO_WAY','REVERSE_ONLY')))
  and (public.doh_detour_has_active_event_link(d.id,true)
    or nullif(d.flood_id_ref,'') is null
    or exists (select 1 from public.doh_flood_routes f where f.id=d.flood_id_ref and f.is_active and f.deleted_at is null))
`;
const privateDir = `
select a.id, a.status, a.mode, b.details->'line' as line, b.details->'guidance' as guidance,
       b.details->'turnContextRevision' as turn_context_revision, b.details->'confirmedTurns' as confirmed_turns
from hdms_private.split_detour_drafts a
join hdms_private.split_detour_directions b on b.detour_id=a.id
where a.id=$1 and a.status='DRAFT' and b.direction=case when $2='FORWARD' then 'ab' else 'ba' end
`;
const get = `select public_detour_id,direction,review_version,review_state,public_revision,staff_draft_id,
 staff_context_fingerprint,approved_turns from hdms_turn_publication.review_receipts where public_detour_id=$1 and direction=$2`;
const insert = `insert into hdms_turn_publication.review_receipts(public_detour_id,direction,review_version,review_state,public_revision,
 staff_draft_id,staff_context_fingerprint,approved_turns)
 values($1,$2,1,$3,$4,$5,$6,$7::jsonb) on conflict(public_detour_id,direction) do nothing returning review_version`;
const update = `update hdms_turn_publication.review_receipts
 set review_version=review_version+1,review_state=$3,public_revision=$4,staff_draft_id=$5,
 staff_context_fingerprint=$6,approved_turns=$7::jsonb,updated_at=statement_timestamp()
 where public_detour_id=$1 and direction=$2 and review_version=$8 returning review_version`;
const row = async (tx,sql,params) => (await tx.query(sql,params)).rows[0] ?? null;
const isPoint = p => Array.isArray(p) && p.length===2 && p.every(Number.isFinite);
function sameTrace(a,b) {
  return Array.isArray(a) && Array.isArray(b) && a.length>=2 && a.length<=4000 &&
    a.length===b.length && a.every((p,i)=>isPoint(p)&&isPoint(b[i])&&p[0]===b[i][0]&&p[1]===b[i][1]);
}
function receiptOf(r) {
  return r?.review_state === "REVIEWED" ? {status:"REVIEWED",routeId:r.public_detour_id,direction:r.direction,
    publicRevision:r.public_revision,draftId:r.staff_draft_id,staffFingerprint:r.staff_context_fingerprint,approved:r.approved_turns} : null;
}

/**
 * db.transaction is deployment adapter-owned, must enforce requested PostgreSQL isolation/readOnly,
 * parameter binding, a bounded deadline and no transparent retry after an uncertain commit.
 * resolveCurrent is server-only canonical public parser + #232 validator, never caller/legacy geometry.
 * authorizeReviewer must verify owner scope and resource association before taking any write path.
 */
export function createConfirmedTurnPublicationPostgres({ db, resolveCurrent, authorizeReviewer }) {
  const snapshot = async (tx,key,draftId) => {
    const publicRow = await row(tx,eligible,[key.routeId,key.direction]);
    if (!publicRow) return null;
    const staffRow = await row(tx,privateDir,[draftId,key.direction]);
    if (!staffRow || !sameTrace(publicRow.explicit_line,staffRow.line)) return null;
    return resolveCurrent({key,publicRow,staffRow});
  };
  return {
    reviewPreview: (reviewer,key,draftId) =>
      db.transaction({isolation:"REPEATABLE READ",readOnly:true}, async tx => {
        const existing=await row(tx,get,[key.routeId,key.direction]);
        if (!await authorizeReviewer({tx,reviewer,key,draftId,existing}))return null;
        return {snapshot:await snapshot(tx,key,draftId),receipt:receiptOf(existing),version:existing?Number(existing.review_version):0};
      }),
    review: (reviewer,key,expected,draftId,decide) =>
      db.transaction({isolation:"SERIALIZABLE",readOnly:false}, async tx => {
        const existing = await row(tx,get,[key.routeId,key.direction]);
        if ((existing ? Number(existing.review_version) : 0) !== expected ||
            !await authorizeReviewer({tx,reviewer,key,draftId,existing})) return null;
        // An authorized withdrawal stays available even if a former route is no longer public,
        // but no identity can create a tombstone for a never-reviewed scope without a separate existing record.
        if (!draftId && !existing) return null;
        const next = decide(draftId ? await snapshot(tx,key,draftId) : null);
        if (next === undefined) return null;
        const params = [key.routeId,key.direction,next ? "REVIEWED":"WITHDRAWN",next?.publicRevision??null,
          next?.draftId??null,next?.staffFingerprint??null,next ? JSON.stringify(next.approved) : null];
        const result = await row(tx,expected===0 ? insert:update,expected===0 ? params:[...params,expected]);
        return result ? {version:Number(result.review_version)} : null;
      }),
    currentRead: key =>
      db.transaction({isolation:"REPEATABLE READ",readOnly:true}, async tx => {
        const receipt = receiptOf(await row(tx,get,[key.routeId,key.direction]));
        if (!receipt) return null;
        const current = await snapshot(tx,key,receipt.draftId);
        return current ? {snapshot:current,receipt} : null;
      }),
  };
}
