import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {requiresHdmsStagedRouteOwner, requiresHdmsStagedAdminRead, resolveHdmsOwnerAccess} from '../supabase/functions/_shared/hdms-site-owner-guard.mjs';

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
 const start=fn.indexOf('const ownerAccess = resolveHdmsOwnerAccess(');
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

test('one shared resolver authorizes button commands without changing public and worker behavior',()=>{
 assert.equal(resolveHdmsOwnerAccess(undefined,undefined,'getSiteOwnerRouteStatusAction'),'hidden');
 for(const [write,read] of [['1','0'],['0','1']]){
  assert.equal(resolveHdmsOwnerAccess(write,read,'getSiteOwnerRouteStatusAction'),'status');
  assert.equal(resolveHdmsOwnerAccess(write,read,'upsertRouteAction'),write==='1'?'owner':'existing');
  assert.equal(resolveHdmsOwnerAccess(write,read,'getAdminOperationalDataAction'),read==='1'?'owner':'existing');
  for(const action of ['getPublicSystemDataAction','syncReportingRowAction','unknown']){
   assert.equal(resolveHdmsOwnerAccess(write,read,action),'existing');
  }
 }
});

test('a status-only rehearsal does not cut over existing readers, writers or worker', () => {
 assert.equal(resolveHdmsOwnerAccess(undefined,undefined,'getSiteOwnerRouteStatusAction','1'),'status');
 for (const action of ['upsertRouteAction','deleteRouteAction','getSystemDataAction','getPublicSystemDataAction','syncReportingRowAction']) {
  assert.equal(resolveHdmsOwnerAccess(undefined,undefined,action,'1'),'existing');
 }
 assert.equal(resolveHdmsOwnerAccess(undefined,undefined,'getSiteOwnerRouteStatusAction','true'),'hidden');
});
