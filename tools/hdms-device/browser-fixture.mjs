import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {createDeviceAuth,digest} from '../../supabase/functions/hdms-api/device-auth.mjs';
import {chromium} from '@playwright/test';
import ts from 'typescript';
const origin='https://hdms-example.test';
const source=(await readFile(new URL('../../lib/hdms-device.ts',import.meta.url),'utf8')).replaceAll('process.env.NEXT_PUBLIC_SUPABASE_URL',JSON.stringify(origin)).replaceAll('process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY','"fake-fixture"').replaceAll('process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY','undefined');
const browserModule=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ESNext}}).outputText;
const browser=await chromium.launch({executablePath:process.env.HDMS_TEST_CHROMIUM});
try {
 const browserPage=await browser.newPage();
 const known=new Map(), challenge=new Map(), tokens=new Set();
 const auth=createDeviceAuth({origin,rpc:async (name,args)=>{
  if(name==='hdms_device_begin')return known.has(args.p_key)&&!!challenge.set(args.p_nonce,args.p_key);
  if(name==='hdms_device_proof_key')return challenge.get(args.p_nonce)===args.p_key?known.get(args.p_key):null;
  if(name==='hdms_device_exchange')return challenge.delete(args.p_nonce)&&!!tokens.add(args.p_token);
  if(name==='hdms_device_check')return tokens.has(args.p_token);
 }});
 await browserPage.route(origin+'/**',async route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/admin/') return route.fulfill({contentType:'text/html',body:'<script type="module">import * as helpers from "/fixture.js"; window.helpers=helpers;</script>'});
  if(url.pathname==='/fixture.js') return route.fulfill({contentType:'text/javascript',body:browserModule});
  const post=route.request().postDataJSON();
  const original=route.request();
  const request=new Request(original.url(),{method:original.method(),headers:await original.allHeaders()});
  const result=await auth.exchange(request,post.action,post.args);
  await route.fulfill({status:result?200:403,json:result||{}});
 });
 await browserPage.goto(origin+'/admin/');
 await browserPage.waitForFunction(()=>!!window.helpers);
 const publicKey=await browserPage.evaluate(()=>window.helpers.createHdmsDeviceCode());
 await assert.rejects(browserPage.evaluate(()=>window.helpers.hdmsDeviceToken()));
 known.set(await digest(publicKey),publicKey);
 const first=await browserPage.evaluate(async ()=>await window.helpers.hdmsDeviceToken());
 assert.equal(first.length,43);
 assert.equal(await browserPage.evaluate(()=>window.helpers.hdmsDeviceToken()),first);
 await browserPage.reload();
 await browserPage.waitForFunction(()=>!!window.helpers);
 assert.equal(await browserPage.evaluate(()=>window.helpers.createHdmsDeviceCode()),publicKey);
 assert.equal(await browserPage.evaluate(() => new Promise((resolve,reject) => {
  const open = indexedDB.open('hdms-pn-owner-device-v1');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
   const db=open.result;
   const read=db.transaction('device').objectStore('device').get('owner');
   read.onerror=() => {db.close(); reject(read.error);};
   read.onsuccess=() => {db.close(); resolve(read.result.privateKey.extractable);};
  };
 })), false);
 const second=await browserPage.evaluate(()=>window.helpers.hdmsDeviceToken());
 assert.notEqual(first,second);
 assert.equal(tokens.size,2);
 console.log('Chromium isolated browser helper: unpaired rejection, persisted nonextractable device, approval and token renewal after reload verified.');
}finally{await browser.close();}
