// Unmounted managed runtime candidate. No fallback credential.
const role = "hdms_focus_operator_invite_runtime";
export function createOperatorInviteConnection({ projectUrl, dsn, postgres }) {
  if (typeof postgres !== "function" || typeof projectUrl !== "string" || typeof dsn !== "string") return null;
  let sql;
  try {
    const project = new URL(projectUrl);
    const ref = /^([a-z]{20})\.supabase\.co$/.exec(project.hostname)?.[1];
    const pool = new URL(dsn);
    if (!ref || project.protocol !== "https:" || project.origin !== projectUrl.replace(/\/$/,"")
      || project.username || project.password || pool.protocol !== "postgresql:"
      || pool.hostname !== "db."+ref+".supabase.co" || pool.pathname !== "/postgres"
      || (pool.port !== "" && pool.port !== "5432") || pool.username !== role || !pool.password
      || pool.search || pool.hash) return null;
    sql = postgres({host:pool.hostname,port:5432,database:"postgres",user:role,
      password:decodeURIComponent(pool.password),ssl:"verify-full",prepare:false,max:2,
      connect_timeout:5,idle_timeout:15,fetch_types:false});
  } catch { return null; }
  if (typeof sql?.begin !== "function") return null;
  return {
    async transaction(mode, work) {
      const readOnly = mode.readOnly === true && mode.isolation === "REPEATABLE READ";
      if (!readOnly && (mode.isolation !== "SERIALIZABLE" || mode.readOnly !== false)) throw Error("operator_invite_mode");
      return sql.begin(readOnly ? "isolation level repeatable read read only" : "isolation level serializable", async tx => {
        await tx`set local statement_timeout = '4000ms'`;
        await tx`set local lock_timeout = '1500ms'`;
        const [i] = await tx`select current_user::text as actual_role, session_user::text as actual_login,
          not (r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication
            or exists (select 1 from pg_catalog.pg_auth_members m where m.member=r.oid)) as restricted
          from pg_catalog.pg_roles r where r.rolname=current_user`;
        if (i?.actual_role !== role || i.actual_login !== role || i.restricted !== true) throw Error("operator_invite_role");
        return work({query: async (statement, values) => ({rows:await tx.unsafe(statement,values)})});
      });
    },
  };
}
