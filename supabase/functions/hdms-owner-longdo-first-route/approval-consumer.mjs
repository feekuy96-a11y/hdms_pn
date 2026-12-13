// Server only; use exclusively after the dedicated managed-owner proof is accepted.
const operation="hdms_consume_longdo_first_route_approval";
const purpose="hdms.owner.longdo.first-route.v1";

export function createDedicatedLongdoApprovalConsumer({ getSupabaseOrigin, getBuiltInServiceKey, transport=fetch }) {
  return async scope=>{
    try {
      const value=getSupabaseOrigin();
      const origin=new URL(value);
      if(origin.protocol!=="https:"||origin.origin!==value||!/^([a-z0-9]+)\.supabase\.co$/.test(origin.hostname)||
         scope.audience!==purpose||typeof scope.expiresAt!=="number")return false;
      // The reserved credential is read here, not returned/exported or provided to Sites/signer.
      const key=getBuiltInServiceKey();
      if(typeof key!=="string"||!key)return false;
      const response=await transport(new URL("/rest/v1/rpc/"+operation,origin),{method:"POST",credentials:"omit",cache:"no-store",
        redirect:"error",signal:AbortSignal.timeout(5_000),
        headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json",Accept:"application/json"},
        body:JSON.stringify({p_issuer:scope.issuer,p_audience:scope.audience,p_actor:scope.actor,p_approval:scope.approvalId,
          p_operation:scope.operationId,p_nonce:scope.nonce,p_version:scope.coordinateVersion,p_exp:scope.expiresAt})});
      return response.ok && await response.json()===true;
    } catch {return false;}
  };
}
