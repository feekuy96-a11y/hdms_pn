import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { ROADNET_CSV_HEADERS } from "../roadnet-csv.mjs";
import { createRoadnetEdgeCandidate } from "./roadnet-edge.candidate.mjs";

const pgModule=process.env.HDMS_ROADNET_PGLITE_MODULE;
test("isolated PostgreSQL: CSV → review → explicit confirm → canonical read-back", {skip: !pgModule}, async ()=>{
  const { PGlite }=await import(pathToFileURL(pgModule).href);
  const pg=new PGlite();
  try {
    await pg.exec("create role anon; create role authenticated; create role service_role;");
    for(const path of ["roadnet-pilot-ledger-base.candidate.sql","roadnet-ledger.candidate.sql"]) {
      await pg.exec(await readFile(new URL(path,import.meta.url),"utf8"));
    }
    const token=n=>"rni1_"+Buffer.alloc(32,n).toString("base64url");
    const hash=x=>createHash("sha256").update(x).digest("hex");
    const piece="11111111-1111-4111-8111-111111111111";
    const op=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
    const env={enabled:"1",origin:"https://pilot.invalid",projectRef:"a".repeat(20),dsn:"postgresql://hdms_roadnet_ingest_runtime:fixture@db."+"a".repeat(20)+".supabase.co/postgres"};
    const dbFactory=()=>({begin:async(mode,fn)=>{
      await pg.exec("begin "+mode+"; set local role hdms_roadnet_ingest_runtime");
      try{
        const result=await fn(async(parts,...args)=>{
          const sql=parts.map((s,i)=>s+(i < args.length ? "$"+(i+1):"")).join("");
          if (sql.includes("session_user::text")) return [{role:"hdms_roadnet_ingest_runtime",login:"hdms_roadnet_ingest_runtime",restricted:true}];
          return (await pg.query(sql,args)).rows;
        });
        await pg.exec("commit");
        return result;
      }catch(e){await pg.exec("rollback");throw e}
    }});
    const handler=createRoadnetEdgeCandidate({...env,postgres:dbFactory});
    await pg.query("insert into hdms_roadnet.registry_piece values ($1,'313','42','201',69759000,90000000)",[piece]);
    await pg.exec("set role hdms_roadnet_ingest_issuer");
    for(const [i,kind] of [[17,"row"],[18,"pavement"]]) assert.equal((await pg.query("select hdms_roadnet.set_pilot_invite($1,$2::uuid,$3,false) v",[hash(token(i)),piece,kind])).rows[0].v,"issued");
    await pg.exec("reset role");
    const req=(action,kind,n,bytes,revision,auth=token(kind==="row"?17:18))=>{
      const headers={origin:env.origin,authorization:"Bearer "+auth,"x-roadnet-piece":piece,"x-roadnet-kind":kind};
      if(action) headers["x-roadnet-action"]=action;
      if(n) headers["x-roadnet-operation"]=op(n);
      if(bytes) headers["content-type"]="text/csv";
      if(revision!==undefined) headers["x-roadnet-revision"]=String(revision);
      return new Request("https://edge.invalid",{method:"POST",headers,body:bytes});
    };
    const row=w=> ROADNET_CSV_HEADERS.row.join(",")+"\n70+000,71+000,"+2*w+","+w+","+w+",synthetic-evidence,synthetic-status,synthetic-note\n";
    const pavement=ROADNET_CSV_HEADERS.pavement.join(",")+"\n70+000,71+000,1,1,2,1,1,-,-,-,-,-,-,synthetic,-,-,-,-\n";
    let r=await handler(req(null,"row",1,row(20)));
    assert.equal(r.status,201); assert.equal(r.headers.get("cache-control"),"no-store");
    r=await handler(req("open","row"));assert.deepEqual((await r.json()).rows,[]);
    r=await handler(req("confirm","row",1,undefined,0)); assert.equal((await r.json()).status,"review_required");
    r=await handler(req("review","row",1));let p=await r.json();assert.equal(p.changes[0].after.totalWidthMm,40000);
    r=await handler(req("confirm","row",1,undefined,p.revision));p=await r.json();assert.equal(p.status,"saved");
    r=await handler(req("open","row"));assert.equal((await r.json()).rows[0].data.totalWidthMm,40000);
    r=await handler(req(null,"row",2,row(20)));assert.equal(r.status,201);
    r=await handler(req("review","row",2));p=await r.json();assert.equal(p.unchanged,1);
    r=await handler(req("confirm","row",2,undefined,p.revision));assert.equal((await r.json()).changed,0);
    r=await handler(req("open","row",undefined,undefined,undefined,token(18)));assert.equal(r.status,403);
    r=await handler(req(null,"pavement",3,pavement));if(r.status!==201)throw Error("synthetic pavement status "+r.status+" "+JSON.stringify(await r.json()));
    r=await handler(req("review","pavement",3));p=await r.json();assert.equal(p.changes[0].after.laneTotal,2);
    r=await handler(req("confirm","pavement",3,undefined,p.revision));assert.equal((await r.json()).status,"saved");
    r=await handler(req("open","pavement"));assert.equal((await r.json()).rows[0].data.laneTotal,2);
    await pg.exec("set role anon");
    await assert.rejects(pg.query("select * from hdms_roadnet.ledger_row"), /permission denied/);
    await pg.exec("reset role");
    console.log("PASS: actual UTF-8 CSV to bounded private HTTP review, confirm, and canonical PostgreSQL read-back for both ledgers, with cross-grant denial and unchanged replay (mocked TLS/login transport only).");
    
  } finally { await pg.close(); }
});
