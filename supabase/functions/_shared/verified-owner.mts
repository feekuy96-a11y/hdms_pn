type Verification = { data: { user: { id: string; is_anonymous?: boolean } | null } | null; error: unknown };
type Verify = (accessToken: string) => Promise<Verification>;
const uid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export type Decision = { ok: true; ownerUid: string } | { ok: false };
const denied = Object.freeze({ ok: false } as const);
// A production adapter, if reviewed separately, verifies through the project's server-side auth.getUser(token).
export function makeOwnerGuard(config: { enabled?: string; ownerUid?: string }, verify: Verify) {
  const expected = config.enabled === "1" && config.ownerUid && uid.test(config.ownerUid) ? config.ownerUid : null;
  return async (headers: Headers): Promise<Decision> => {
    if (!expected) return denied;
    const raw = headers.get("authorization");
    if (!raw || raw.length > 8192) return denied;
    const token = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(raw)?.[1];
    if (!token) return denied;
    try {
      const result = await verify(token);
      const user = result.data?.user;
      if (result.error || !user || user.is_anonymous !== false || user.id !== expected) return denied;
      return { ok: true, ownerUid: user.id };
    } catch {
      return denied;
    }
  };
}
