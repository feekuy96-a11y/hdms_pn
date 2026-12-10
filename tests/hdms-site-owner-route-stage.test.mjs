import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {requiresHdmsStagedRouteOwner, requiresHdmsStagedAdminRead} from '../supabase/functions/_shared/hdms-site-owner-guard.mjs';

const writes=['upsertRouteAction','deleteRouteAction','restoreRouteAction','setIncidentStatusAction','toggleDetourStatusAction','saveTimelineUpdateAction',
 'replaceEventDetourLinksAction', 'upsertMitigationProjectAction', 'deleteMitigationProjectAction',
 'updateHighwayLayerAction', 'deleteHighwayLayerAction', 'updateMapStyleAction',
 'saveOfficeAction', 'deleteOfficeAction', 'updateSystemSettingsAction',
 'uploadExternalMediaAction', 'deleteExternalMediaAction', 'getExternalJobsAction', 'retryExternalJobAction'
];
test('owner action staging is inert unless opted in and never gates public reads or other scoped modules',()=>{
 for(const action of writes) {
  for(const flag of [undefined,'','0','true',true]) assert.equal(requiresHdmsStagedRouteOwner(flag,action),false);
  assert.equal(requiresHdmsStagedRouteOwner('1',action),true);
 }
 for(const action of ['getPublicSystemDataAction','getSystemDataAction','snapRouteAction','getEventDetourLinksAction','syncReportingRowAction','unknown']) {
  assert.equal(requiresHdmsStagedRouteOwner('1',action),false);
 }
});
test('existing Edge handler checks authority before using the service-role client',()=>{
 const fn=readFileSync(new URL('../supabase/functions/hdms-api/index.ts',import.meta.url),'utf8');
 const start=fn.indexOf('if (ownerStatus || requiresHdmsStagedRouteOwner(');
 const db=fn.indexOf('const db = createClient(url, mutation && serviceKey');
 assert.ok(start>0&&db>start);
 assert.match(fn.slice(start,db),/await verifyOwner\(authorization\)[\s\S]*?, 403\)/);
});

test('admin read stage is independent, exact and leaves public data and worker schedule alone',()=>{
 for(const name of ['getSystemDataAction','getAdminOperationalDataAction','getAdminStaticGisDataAction']){
  assert.equal(requiresHdmsStagedAdminRead(undefined,name),false);
  assert.equal(requiresHdmsStagedAdminRead('1',name),true);
  assert.equal(requiresHdmsStagedRouteOwner('1',name),false);
 }
 for(const name of ['getPublicSystemDataAction','syncReportingRowAction','getSiteOwnerRouteStatusAction','upsertRouteAction']){
  assert.equal(requiresHdmsStagedAdminRead('1',name),false);
 }
 const client=readFileSync(new URL('../lib/hdms-api.ts',import.meta.url),'utf8');
 assert.match(client,/NEXT_PUBLIC_HDMS_SITE_OWNER_READ_STAGE === "1" && action === "getSystemDataAction"[\s\S]*?throw new Error/);
});
