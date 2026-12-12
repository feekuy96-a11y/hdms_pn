export const pn2065OwnerRedirect = "https://feekuy96-a11y.github.io/hdms_pn/admin/";
export const pn2065OwnerStart = "#pn2065-owner-link";
export const pn2065OwnerPending = "hdms:pn2065-owner-link-pending";
const maxAge = 60 * 60 * 1000;

export function resolvePn2065OwnerLink({ enabled, href, pendingAt, now = Date.now() }) {
  if (enabled !== true) return "off";
  const u = new URL(href), base = new URL(pn2065OwnerRedirect);
  if (u.origin !== base.origin || u.pathname !== base.pathname) return "off";
  if (!u.search && u.hash === pn2065OwnerStart) return "start";
  if (u.hash || u.searchParams.getAll("code").length !== 1 || Array.from(u.searchParams.keys()).some(k=>k !== "code"))
    return "off";
  const issued = Number(pendingAt);
  return issued > 0 && issued <= now && now - issued <= maxAge ? "finish" : "off";
}

export async function requestPn2065OwnerLink({ signInWithOtp, email }) {
  const address = email.trim();
  if (address.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return false;
  const { error } = await signInWithOtp({
    email: address,
    options: {shouldCreateUser:false,emailRedirectTo:pn2065OwnerRedirect},
  });
  return !error;
}
