// Factory to be wired only in the separately authorized dedicated Edge package.
import { createOwnerFocusSaveHandler } from "./owner-focus-save-handler.mjs";
import { createDirectFocusOperations } from "./direct-focus-operations.mjs";
import { createDirectFocusPostgres } from "./direct-focus-postgres.mjs";
export function createDirectFocusEdge({ownerEnabled,publicEnabled,ownerOrigin,citizenOrigin,auth,db,readEligibilityWitness}={}) {
  const store=createDirectFocusPostgres({db,readEligibilityWitness});
  const operations=createDirectFocusOperations();
  const owner=createOwnerFocusSaveHandler({enabled:ownerEnabled===true && !!store,ownerOrigin,auth,store,
    prepare:operations.prepare,save:operations.save});
  return {owner,async publicRead(req) {
    const origin=req.headers.get("Origin");
    const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
    if(origin!==null){
      try{
        if(new URL(citizenOrigin).protocol!=="https:"||new URL(citizenOrigin).origin!==citizenOrigin||origin!==citizenOrigin)
          return Response.json(null,{status:403,headers});
        headers["Access-Control-Allow-Origin"]=origin;headers.Vary="Origin";
      }catch{return Response.json(null,{status:403,headers});}
    }
    const answer=(data,status=200)=>Response.json(data,{status,headers});
    if(publicEnabled!==true||!store)return answer(null);
    if(req.method!=="GET")return answer(null,405);
    const params=new URL(req.url).searchParams;
    if ([...params].length!==3) return answer(null,400);
    const revision=params.get("revision");
    if(typeof revision!=="string"||!/^[a-f\d]{64}$/.test(revision))return answer(null,400);
    const scope={routeId:params.get("routeId"),direction:params.get("direction")};
    return answer(await operations.publicRead({scope,revision,store}));
  }};
}
