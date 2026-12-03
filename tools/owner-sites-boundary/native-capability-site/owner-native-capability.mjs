// Native private Site's capability-only D1 gate. No credential or route data can be written.
const scope = "hdms-owner-longdo-pattani-doh-hospital-ab-initial";
const encoder = new TextEncoder();
function sameScope(value){return value===scope;}
async function keyFor(){
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode("hdms-owner-capability-v1\0"+scope)));
  return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
}
export function createInitialLongdoReservation(env, expectedOwner) {
  // The caller supplies the configured owner, never an unverified Request identity.
  const deadlineText=env?.HDMS_OWNER_LONGDO_ONE_USE_ENDS_AT;
  const deadline=typeof deadlineText==="string" && /^\d{10}$/.test(deadlineText) ? Number(deadlineText) : 0;
  const enabled=env?.HDMS_OWNER_LONGDO_ONE_USE_ENABLED==="1" && deadline>0 &&
    typeof expectedOwner==="string" && expectedOwner.length>0 && typeof env.DB?.withSession==="function";
  return async (verifiedSubject, requestedScope) => {
    if (!enabled || verifiedSubject!==expectedOwner || !sameScope(requestedScope)) return false;
    try {
      const decision=await env.DB.withSession("first-primary").prepare(
        `INSERT INTO hdms_owner_native_capability (scope_hash,used,deadline)
         SELECT ?1,1,?2 WHERE ?2>unixepoch() AND ?2<=unixepoch()+604800
         ON CONFLICT(scope_hash) DO NOTHING RETURNING used`
      ).bind(await keyFor(),deadline).first();
      return decision?.used===1;
    } catch { return false; }
  };
}
