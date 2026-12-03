import { createServer } from "node:https";
import { appendFileSync, readFileSync } from "node:fs";
const [keyPath, certPath, auditPath] = process.argv.slice(2);
if (!keyPath || !certPath || !auditPath) throw new Error("isolated fixture setup missing");
const tls={key:readFileSync(keyPath),cert:readFileSync(certPath)};
const api="http://127.0.0.1:54321";
const routeEdge="http://127.0.0.1:54389";
const pageServer="http://127.0.0.1:31903";
const alwaysDrop=new Set(["host","connection","content-length","transfer-encoding","keep-alive","expect","upgrade","te"]);
const responseDrop=new Set(["connection","content-encoding","content-length","transfer-encoding"]);
const projectRoutes=["/auth/v1/otp","/auth/v1/verify","/auth/v1/token","/auth/v1/user","/auth/v1/logout"];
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
