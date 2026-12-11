import { createOwnerFocusSaveHandler } from "./owner-focus-save-handler.mjs";
import { createPrivateFocusPostgres } from "./direct-focus-postgres.mjs";
import { privateFocusCheckpoint } from "./private-focus-checkpoint.mjs";

export function createPrivateFocusEdge({ enabled, ownerOrigin, auth, db }) {
  const store = createPrivateFocusPostgres({ db });
  const handle = createOwnerFocusSaveHandler({
    enabled, ownerOrigin, auth, store,
    async prepare({ owner, scope, store }) {
      const state = await privateFocusCheckpoint({ owner, scope, store });
      return state.status === "ready" ? { ...state, scope: { routeId: scope.routeId, direction: scope.direction } } : state;
    },
    async save({ owner, command, store }) {
      if (!command || typeof command !== "object" || Object.keys(command).length !== 2 ||
          !Object.hasOwn(command, "scope") || !Object.hasOwn(command, "change") || !command.change)
        return { status: "invalid" };
      return privateFocusCheckpoint({ owner, scope: command.scope, change: command.change, store });
    },
  });
  return async request => {
    const response = await handle(request);
    if (response.status === 401 || response.status === 403) console.warn("private_focus_access_denied", response.status);
    return response;
  };
}
