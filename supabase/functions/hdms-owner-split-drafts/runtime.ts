import {createClient} from "npm:@supabase/supabase-js@2.118.0";
import {createOwnerNonceConsumer} from "../_shared/hdms-private-owner-proof.mjs";
import {BUCKET} from "../hdms-split-detour-drafts/handler.ts";
import {createProtectedSplitReceiver} from "./receiver.ts";

function disabled() {return Response.json({error:"owner_split_unavailable"},{status:503,headers:{"Cache-Control":"private, no-store"}});}
export async function configureProtectedSplit(profile:"drafts"|"media"):Promise<(request:Request)=>Response|Promise<Response>> {
  if (Deno.env.get("HDMS_OWNER_SPLIT_EDGE_ENABLED")!=="1" ||
      (profile==="media" && Deno.env.get("HDMS_OWNER_SPLIT_MEDIA_EDGE_ENABLED")!=="1")) return disabled;
  const pick=(name:string)=>Deno.env.get(name)??"";
  const edgeOrigin=pick("HDMS_OWNER_SPLIT_EDGE_ORIGIN"),siteOrigin=pick("HDMS_OWNER_SPLIT_SITE_ORIGIN"),
    expectedActor=pick("HDMS_OWNER_SPLIT_ACTOR"),encodedKey=pick("HDMS_OWNER_SPLIT_ED25519_PUBLIC_KEY"),
    project=pick("SUPABASE_URL"),service=pick("SUPABASE_SERVICE_ROLE_KEY");
  try {
    if(!/^[A-Za-z0-9_-]{43}$/u.test(encodedKey)||!service||new URL(project).protocol!=="https:"||new URL(project).origin!==project)
      return disabled;
    const bytes=Uint8Array.from(atob(encodedKey.replaceAll("-","+").replaceAll("_","/")+"="),c=>c.charCodeAt(0));
    if(bytes.length!==32) return disabled;
    const publicKey=await crypto.subtle.importKey("raw",bytes,{name:"Ed25519"},false,["verify"]);
    const db=createClient(project,service,{auth:{persistSession:false,autoRefreshToken:false}});
    const rpc=(name:string,args:Record<string,unknown>)=>Promise.resolve(db.rpc(name,args));
    return createProtectedSplitReceiver({enabled:true,profile,edgeOrigin,siteOrigin,expectedActor,publicKey,
      consumeNonce:createOwnerNonceConsumer(rpc),serverRpc:rpc,
      createStorage:()=>{
        const bucket=db.storage.from(BUCKET);
        return {
          async upload(path,blob,mimeType){
            const {error}=await bucket.upload(path,Uint8Array.from(blob),{contentType:mimeType,upsert:false});
            if(error) throw new Error("private_upload_failed");
          },
          async remove(paths){if((await bucket.remove(paths)).error) throw new Error("private_remove_failed");},
          async sign(){throw new Error("signed photo links disabled for owner receiver");},
          async download(path){
            const {data,error}=await bucket.download(path);
            return error?null:data;
          },
        };
      },
    });
  } catch {return disabled;}
}
