// Disposable-project administrator only. Never mount as a public API.
const sql = "select hdms_focus_operator_invite.admin_grant($1,$2,$3,$4,$5::integer) as changed";
const valid = scope => /^[\w-]{1,64}$/.test(scope?.routeId ?? "") &&
  ["FORWARD", "REVERSE"].includes(scope?.direction);
async function hash(token) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}
export async function issueOperatorFocusInvite(admin, scope, ttl = 7200) {
  if (!valid(scope) || !Number.isInteger(ttl) || ttl < 1 || ttl > 7200) return null;
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = "hfo1_" + btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  const digest = await hash(token);
  const result = await admin.query(sql, ["issue", digest, scope.routeId, scope.direction, ttl]);
  return result.rows[0]?.changed === true ? { token, digest } : null;
}
export async function revokeOperatorFocusInvite(admin, scope, digest) {
  if (!valid(scope) || !/^[a-f0-9]{64}$/.test(digest ?? "")) return false;
  const result = await admin.query(sql, ["revoke", digest, scope.routeId, scope.direction, 0]);
  return result.rows[0]?.changed === true;
}
