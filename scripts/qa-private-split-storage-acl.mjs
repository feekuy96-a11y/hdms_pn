import assert from "node:assert/strict";
const api="http://127.0.0.1:54321";
const bridge="http://127.0.0.1:31903";
const action=async body=>{
  const r=await fetch(bridge+"/hdms_pn/api/local-split-detour-drafts/",{method:"POST",headers:{
    origin:bridge,"sec-fetch-site":"same-origin","x-hdms-local":"1","content-type":"application/json"},body:JSON.stringify(body)});
  assert.ok(r.ok,"local draft response status "+r.status);
  return r.json();
};
const page=await action({action:"listDrafts"});
assert.equal(page.items.length,2);
let example;
for(const {detourId} of page.items){
  const {details}=await action({action:"readDraft",detourId});
  for(const ep of [details.ab.start,details.ab.end,details.ba.start,details.ba.end]){
    const photo=new URL(ep.url);
    assert.equal(photo.origin,"https://split-storage-fixture.supabase.co");
    assert.ok(photo.pathname.startsWith("/storage/v1/object/sign/hdms-split-detour-drafts-private/"));
    const suffix=photo.pathname.slice("/storage/v1/object/sign/".length);
    for(const site of ["/storage/v1/object/","/storage/v1/object/public/"]){
      const denied=await fetch(api+site+suffix,{headers:{apikey:process.env.QA_LOCAL_ANON_KEY,
        Authorization:"Bearer "+process.env.QA_LOCAL_ANON_KEY}});
      assert.ok(denied.status>=400&&denied.status<500,"guest media access status "+denied.status);
    }
    const allowed=await fetch(api+photo.pathname+photo.search);
    assert.ok(allowed.ok,"real signed download status "+allowed.status);
    assert.deepEqual(new Uint8Array(await allowed.arrayBuffer()).slice(0,8),Uint8Array.of(137,80,78,71,13,10,26,10));
    example=photo;
  }
}
const localService=process.env.QA_LOCAL_SERVICE_ROLE_KEY;
const minted=await fetch(api+example.pathname,{method:"POST",headers:{"content-type":"application/json",
  apikey:localService,Authorization:"Bearer "+localService},body:JSON.stringify({expiresIn:2})});
assert.ok(minted.ok,"short-duration signing status "+minted.status);
const short=(await minted.json()).signedURL;
assert.ok(typeof short==="string"&&short.startsWith("/object/sign/"));
const target=api+"/storage/v1"+short;
assert.ok((await fetch(target)).ok,"short-lived photo URL works before expiry");
await new Promise(resolve=>setTimeout(resolve,3500));
const expired=await fetch(target);
assert.ok(expired.status>=400&&expired.status<500,"expired photo URL status "+expired.status);
console.log("Actual Storage: eight synthetic PNGs signed, downloaded, denied unsigned; short signature expired.");
