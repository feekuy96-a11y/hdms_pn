// The invite runtime only calls one scoped function; no native actor ID or table grants.
export function createOperatorFocusInvitePostgres({ db }) {
  if (typeof db?.transaction !== "function") return null;
  return {
    transaction(mode, work) {
      return db.transaction(mode, tx => {
        const sql = "select hdms_focus_operator_invite.checkpoint($1,$2,$3,$4,$5::bigint,$6::text::jsonb) as value";
        let grant;
        async function call(op, { routeId, direction }, version = 0, saved = "{}") {
          if (!grant || routeId !== grant.routeId || direction !== grant.direction) throw Error("focus_invite_scope");
          return (await tx.query(sql, [op, grant.hash, routeId, direction, version, saved])).rows[0]?.value ?? null;
        }
        return work({
          async authorizeOwnerScope({ inviteHash }, scope) {
            grant = undefined;
            if (typeof inviteHash !== "string" || !/^[a-f0-9]{64}$/.test(inviteHash)) return false;
            grant = { ...scope, hash: inviteHash };
            if ((await call("access", scope))?.allowed === true) return true;
            grant = undefined;
            return false;
          },
          async readEligibleRoute(scope) {
            const value = await call("route", scope), revision = Number(value?.geometry_revision);
            return Number.isSafeInteger(revision) && revision > 0 ? { ...value, geometry_revision: revision } : null;
          },
          async readPrivateSlot(scope) {
            const value = await call("slot", scope);
            return value && { version: Number(value.version), saved: value.saved };
          },
          async compareAndSavePrivateSlot(scope, version, saved) {
            if (mode.readOnly || mode.isolation !== "SERIALIZABLE") throw Error("focus_invite_transaction");
            const value = await call("save", scope, version, JSON.stringify(saved));
            return value && Number(value.version);
          },
        });
      });
    },
  };
}
