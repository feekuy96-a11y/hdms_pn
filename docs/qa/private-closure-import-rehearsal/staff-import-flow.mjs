/**
 * Unmounted one-event staff import flow. No network implementation, storage, credentials or public export.
 * Trusted host must supply an authenticated operator transport. Server rechecks authorization, live guard,
 * existing parent and conflict semantics on EVERY operation; a UI check is never authorization.
 * lookup(eventId) -> {eventId, status: 'available'|'exists'|'missing'|'blocked'}
 * validate({eventId,draftJson}) -> {eventId,status:'ready',token,expiresAt} or a rejection.
 * Token: short-lived, opaque, bound server-side to the authorized operator + event + exact normalized payload
 * and server-issued operation ID; skip raw private fields in any token, log, or receipt.
 * commit({eventId,token}) -> {eventId,status:'inserted'|'exists'|'blocked'|'expired', receipt?}.
 * Server atomically rechecks token and guard, inserts with ON CONFLICT(event_id) DO NOTHING, and returns
 * the same safe receipt on replay of that operation; never updates an existing row or publishes a notice.
 */
export function createPrivateClosureStaffFlow(transport,clock=Date.now) {
  if (typeof transport?.lookup !== 'function' || typeof transport?.validate !== 'function' ||
      typeof transport?.commit !== 'function' || typeof clock !== 'function') {
    throw new TypeError('Verified operator transport required');
  }
  let state = Object.freeze({phase:'idle'});
  let revision = 0, prepared = null;
  const sameEvent=(response,eventId)=>response?.eventId===eventId;
  function set(next) { state = Object.freeze(next); return state; }
  function report(phase,eventId) { return set({phase,eventId}); }

  async function lookup(eventId) {
    if (state.phase === 'committing') return state;
    const key = ++revision;
    prepared = null;
    if (typeof eventId !== 'string' || eventId.length < 1 || eventId.length > 128 || eventId.trim() !== eventId) {
      return set({ phase: 'invalid-event' });
    }
    report('looking-up', eventId);
    try {
      const res = await transport.lookup(eventId);
      if (key !== revision) return state;
      return report(sameEvent(res,eventId) && ['available','exists','missing','blocked'].includes(res.status)
        ? res.status : 'blocked', eventId);
    } catch {
      return key !== revision ? state : report('lookup-unavailable', eventId);
    }
  }

  async function validate(draftJson) {
    if (!['available','validating','ready','rejected','validation-unavailable'].includes(state.phase)) return state;
    const { eventId } = state;
    const key = ++revision;
    prepared = null;
    if (typeof draftJson !== 'string' || new TextEncoder().encode(draftJson).length > 1_050_000) {
      return report('rejected', eventId);
    }
    try {
      if (JSON.parse(draftJson)?.eventId !== eventId) return report('rejected',eventId);
    } catch {
      return report('rejected',eventId);
    }
    report('validating', eventId);
    try {
      const res = await transport.validate({eventId,draftJson});
      if (key !== revision) return state;
      if (!sameEvent(res,eventId) || res.status !== 'ready' || typeof res.token !== 'string' ||
          !res.token || !Number.isSafeInteger(res.expiresAt) || res.expiresAt <= clock()) {
        return report('rejected',eventId);
      }
      prepared = { token: res.token, expiresAt: res.expiresAt, draftJson };
      return report('ready',eventId);
    } catch {
      return key !== revision ? state : report('validation-unavailable',eventId);
    }
  }

  async function commit(typedEventId,currentDraftJson) {
    if (state.phase !== 'ready' || typedEventId !== state.eventId || !prepared) return state;
    const { eventId } = state;
    if (prepared.draftJson !== currentDraftJson) {
      prepared = null;
      return report('available',eventId);
    }
    const { token, expiresAt } = prepared;
    prepared = null;
    if (expiresAt <= clock()) return report('expired',eventId);
    report('committing',eventId);
    try {
      const res = await transport.commit({eventId,token});
      if (!sameEvent(res,eventId)) return report('commit-unknown',eventId);
      if (res.status === 'inserted' && typeof res.receipt === 'string' && res.receipt) {
        return set({phase:'inserted',eventId,receipt:res.receipt});
      }
      if (['exists','blocked','expired'].includes(res.status)) return report(res.status,eventId);
      return report('commit-unknown',eventId);
    } catch {
      // Response lost can mean committed. Never retry silently. Call lookup explicitly before a new attempt.
      return report('commit-unknown',eventId);
    }
  }

  function discardValidation() {
    if (!['validating','ready','rejected','validation-unavailable'].includes(state.phase)) return state;
    ++revision;
    prepared = null;
    return report('available',state.eventId);
  }

  return Object.freeze({ getState: () => state, lookup, validate, commit, discardValidation });
}
