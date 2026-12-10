const OWNER_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$(?![\s\S])/;
const BEARER_JWT = /^Bearer +([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$(?![\s\S])/i;

/**
 * Build the staged owner check. Not installed on any live handler.
 * @param {{
 *   enabled?: boolean,
 *   ownerUserId?: string,
 *   auth?: { getUser(token: string): Promise<{
 *     data?: { user: null | { id: string, is_anonymous?: boolean, email_confirmed_at?: string } },
 *     error: unknown
 *   }> }
 * }} [config] Pass only server-owned config and this project's Supabase Auth client.
 */
export function createHdmsSiteOwnerGuard({ enabled = false, ownerUserId, auth } = {}) {
  return async function verifyOwner(authorization) {
    if (enabled !== true) return false;
    if (typeof ownerUserId !== 'string' || !OWNER_UUID.test(ownerUserId)) return false;
    if (typeof authorization !== 'string' || authorization.length > 8192) return false;
    const token = BEARER_JWT.exec(authorization)?.[1];
    if (!token || !auth) return false;

    try {
      const { data, error } = await auth.getUser(token);
      const user = data?.user;
      return (
        error === null &&
        user?.id === ownerUserId &&
        user.is_anonymous !== true &&
        typeof user.email_confirmed_at === 'string' &&
        user.email_confirmed_at.length > 0
      );
    } catch {
      return false;
    }
  };
}

// Existing browser actions only. The report nudge is shared with the worker.
const STAGED_OWNER_ACTIONS = new Set([
  'upsertRouteAction', 'deleteRouteAction', 'restoreRouteAction',
  'setIncidentStatusAction', 'toggleDetourStatusAction', 'saveTimelineUpdateAction',
  'replaceEventDetourLinksAction', 'upsertMitigationProjectAction', 'deleteMitigationProjectAction',
  'updateHighwayLayerAction', 'deleteHighwayLayerAction', 'updateMapStyleAction',
  'saveOfficeAction', 'deleteOfficeAction', 'updateSystemSettingsAction',
  'uploadExternalMediaAction', 'deleteExternalMediaAction',
  'getExternalJobsAction', 'retryExternalJobAction',
]);

export function requiresHdmsStagedRouteOwner(flag, action) {
  return flag === '1' && STAGED_OWNER_ACTIONS.has(action);
}

const STAGED_OWNER_ADMIN_READS = new Set([
  'getSystemDataAction', 'getAdminOperationalDataAction', 'getAdminStaticGisDataAction',
]);

export function requiresHdmsStagedAdminRead(flag, action) {
  return flag === '1' && STAGED_OWNER_ADMIN_READS.has(action);
}

/**
 * One decision point for existing HDMS admin commands. The worker and public
 * readers keep their own existing behavior, independent of browser sessions.
 */
export function resolveHdmsOwnerAccess(writeFlag, readFlag, action, statusFlag) {
  if (action === 'getSiteOwnerRouteStatusAction') {
    return writeFlag === '1' || readFlag === '1' || statusFlag === '1' ? 'status' : 'hidden';
  }
  if (requiresHdmsStagedRouteOwner(writeFlag, action) || requiresHdmsStagedAdminRead(readFlag, action)) {
    return 'owner';
  }
  return 'existing';
}
