// Deliberately not under supabase/functions: no CLI deploy/config entry.
import { createOperatorInviteConnection } from "./operator-invite-connection.candidate.mjs";
import { createOperatorFocusInviteHandler } from "./operator-focus-invite.mjs";
import { createOperatorFocusInvitePostgres } from "./operator-focus-invite-postgres.mjs";

export function buildOperatorInviteEdge(
  env: { get(name: string): string | undefined },
  postgres: unknown,
) {
  const enabled = env.get("HDMS_FOCUS_OPERATOR_INVITE_ENABLED") === "1";
  const db = enabled ? createOperatorInviteConnection({
    projectUrl: env.get("SUPABASE_URL"),
    dsn: env.get("HDMS_FOCUS_OPERATOR_INVITE_DATABASE_URL"),
    postgres,
  }) : null;
  return createOperatorFocusInviteHandler({
    enabled, origin: env.get("HDMS_FOCUS_WEB_ORIGIN"),
    store: createOperatorFocusInvitePostgres({ db }),
  });
}
// The future reviewed Deno entry injects pinned npm:postgres@3.4.7 and Deno.env.
// Keep the platform-specific import in that entry, out of Next and Node.
