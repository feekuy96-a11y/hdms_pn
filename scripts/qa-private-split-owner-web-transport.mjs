import { createServer } from "node:https";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const [keyPath, certPath, auditPath, otpState] = process.argv.slice(2);
if (!keyPath || !certPath || !auditPath || !otpState || process.env.HDMS_QA_INTEGRATED_OWNER!=="1") throw new Error("isolated fixture setup missing");
const tls={key:readFileSync(keyPath),cert:readFileSync(certPath)};
const api="http://127.0.0.1:54321";
const routeEdge="http://127.0.0.1:54389";
const pageServer="http://127.0.0.1:31903";
const alwaysDrop=new Set(["host","connection","content-length","transfer-encoding","keep-alive","expect","upgrade","te"]);
const responseDrop=new Set(["connection","content-encoding","content-length","transfer-encoding"]);
const projectRoutes=["/auth/v1/otp","/auth/v1/verify","/auth/v1/token","/auth/v1/user","/auth/v1/logout"];
const allowedOrigin="https://127.0.0.1:54391";
const testEmails=new Set(["split-owner@sample.test","split-other@sample.test"]);
const shortCodes={}; let sequence=0;
async function issueDisposableOtp(req,res){
  if(req.headers.origin!==allowedOrigin)return res.writeHead(403).end();
  const cors={"access-control-allow-origin":allowedOrigin,"vary":"Origin","cache-control":"private, no-store",
    "access-control-allow-methods":"POST","access-control-allow-headers":"authorization,apikey,content-type,x-client-info,x-supabase-api-version"};
  if(req.method==="OPTIONS")return res.writeHead(204,cors).end();
  if(req.method!=="POST")return res.writeHead(405,cors).end();
  let content="";
  for await(const part of req){ content+=part.toString(); if(content.length>1_024)return res.writeHead(400,cors).end(); }
  const input=JSON.parse(content);
  if(input.create_user!==false || typeof input.email!=="string" || !testEmails.has(input.email))
    return res.writeHead(400,cors).end();
  const key=process.env.QA_LOCAL_SERVICE_ROLE_KEY;
  if(!key)return res.writeHead(503,cors).end();
  // Official real-GoTrue test surface. Never send mail; delivery is a private
  // mode-0600 fixture inspected only by the Playwright runner, not the app.
  const response=await fetch(api+"/auth/v1/admin/generate_link",{method:"POST",redirect:"error",
    headers:{apikey:key,authorization:"Bearer "+key,"content-type":"application/json"},
    body:JSON.stringify({type:"magiclink",email:input.email,redirect_to:allowedOrigin+"/hdms_pn/admin/"})});
  if(!response.ok)return res.writeHead(502,cors).end();
  const data=await response.json();
  const code=data.email_otp??data.properties?.email_otp;
  if(typeof code!=="string" || !/^\d{6,10}$/.test(code))return res.writeHead(502,cors).end();
  shortCodes[input.email]={seq:++sequence,code};
  writeFileSync(otpState,JSON.stringify(shortCodes),{mode:0o600});
  return res.writeHead(200,{...cors,"content-type":"application/json"}).end("{}");
}

async function pipe(upstream,req,res){
  const headers=Object.fromEntries(Object.entries(req.headers).filter(([key])=>!alwaysDrop.has(key)));
  const body=["GET","HEAD","OPTIONS"].includes(req.method)?undefined:req;
  const result=await fetch(upstream,{method:req.method,headers,body,duplex:body?"half":undefined,redirect:"error"});
  res.writeHead(result.status,Object.fromEntries([...result.headers].filter(([key])=>!responseDrop.has(key))));
  if(result.body)for await(const chunk of result.body)res.write(chunk);
  res.end();
}
createServer(tls,async(req,res)=>{
  try {
    const u=new URL(req.url,"https://127.0.0.1:54390");
    if(u.origin!=="https://127.0.0.1:54390")return res.writeHead(404).end();
    if(u.pathname==="/auth/v1/otp")return await issueDisposableOtp(req,res);
    if(u.pathname==="/functions/v1/hdms-split-detour-drafts")return await pipe(routeEdge,req,res);
    if(u.pathname.startsWith("/rest/v1/rpc/"))appendFileSync(auditPath,"rpc\n",{encoding:"utf8"});
    if(u.pathname.startsWith("/storage/v1/object/sign/") && req.method==="POST")appendFileSync(auditPath,"sign\n",{encoding:"utf8"});
    if (!projectRoutes.includes(u.pathname) && !["/rest/v1/","/storage/v1/"].some(prefix=>u.pathname.startsWith(prefix)))
      return res.writeHead(404).end();
    return await pipe(api+u.pathname+u.search,req,res);
  }catch{if(!res.headersSent)res.writeHead(502);res.end();}
}).listen(54390,"127.0.0.1");
createServer(tls,async(req,res)=>{
  try {
    const u=new URL(req.url,"https://127.0.0.1:54391");
    if(u.origin!=="https://127.0.0.1:54391" || !u.pathname.startsWith("/hdms_pn/") || !["GET","HEAD"].includes(req.method))
      return res.writeHead(404).end();
    return await pipe(pageServer+u.pathname+u.search,req,res);
  }catch{if(!res.headersSent)res.writeHead(502);res.end();}
}).listen(54391,"127.0.0.1");
