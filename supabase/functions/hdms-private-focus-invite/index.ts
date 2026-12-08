import { createFocusConnection } from "../_shared/hosted-focus-connection.ts";
import { createPrivateFocusInviteHandler } from "../_shared/private-focus-invite.mjs";
import { createPrivateFocusInvitePostgres } from "../_shared/private-focus-invite-postgres.mjs";

const enabled = Deno.env.get("HDMS_FOCUS_INVITE_ENABLED") === "1";
const db = enabled ? createFocusConnection("hdms_focus_invite_runtime", "HDMS_FOCUS_INVITE_DATABASE_URL") : undefined;
Deno.serve(createPrivateFocusInviteHandler({
  enabled,
  origin: Deno.env.get("HDMS_FOCUS_INVITE_WEB_ORIGIN"),
  store: createPrivateFocusInvitePostgres({ db }),
}));
