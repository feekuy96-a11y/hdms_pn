import postgres from "npm:postgres@3.4.7";

type SqlMode = { isolation: "REPEATABLE READ" | "SERIALIZABLE"; readOnly: boolean };

export function createFocusConnection(role: "hdms_focus_runtime" | "hdms_focus_reader" | "hdms_focus_private_runtime" | "hdms_focus_invite_runtime", key: string) {
  const dsn = Deno.env.get(key);
  if (!dsn) return undefined;
  const sql = postgres(dsn, { prepare: false, max: 2, connect_timeout: 5, idle_timeout: 15, ssl: "verify-full" });
  return {
    transaction<T>(mode: SqlMode, work: (tx: {
      query: (statement: string, values: (string | number)[]) => Promise<{ rows: Record<string, unknown>[] }>
    }) => Promise<T>) {
      const readOnly = mode.readOnly === true && mode.isolation === "REPEATABLE READ";
      if (!readOnly && (mode.isolation !== "SERIALIZABLE" || mode.readOnly !== false || (role !== "hdms_focus_runtime" && role !== "hdms_focus_private_runtime" && role !== "hdms_focus_invite_runtime")))
        throw Error("invalid_focus_transaction");
      return sql.begin(readOnly ? "isolation level repeatable read read only" : "isolation level serializable", async (tx) => {
        const [identity] = await tx`select current_user::text as actual_role`;
        if(identity?.actual_role !== role) throw Error("unexpected_focus_role");
        await tx`set local statement_timeout = '4000ms'`;
        await tx`set local lock_timeout = '1500ms'`;
        return await work({ query: async (statement, values) => ({rows: await tx.unsafe(statement, values)}) });
      });
    },
  };
}
