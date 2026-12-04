import { encode, decode } from "npm:jpeg-js@0.4.4";
import { certifyClosureJpeg } from "../../supabase/functions/hdms-api/closure-photo-jpeg.ts";

Deno.test("closure managed JPEG re-encodes pixels and never publishes attached APP1 metadata",async()=>{
  const frame=encode({width:2,height:2,data:new Uint8Array([0,255,0,255,0,255,0,255,0,255,0,255,0,255,0,255])},80).data;
  const marker=new TextEncoder().encode("Exif\0\0 private-camera-gps");
  const tagged=new Uint8Array(frame.length+4+marker.length);
  tagged.set(frame.subarray(0,2));
  tagged.set([0xff,0xe1,(marker.length+2)>>8,(marker.length+2)&255],2);
  tagged.set(marker,6);tagged.set(frame.subarray(2),6+marker.length);
  const value=await certifyClosureJpeg("data:image/jpeg;base64,"+btoa(String.fromCharCode(...tagged)));
  const bytes=Uint8Array.from(atob(value.split(",")[1]),c=>c.charCodeAt(0));
  if(new TextDecoder().decode(bytes).includes("private-camera-gps"))throw Error("metadata survived");
  const image=decode(bytes,{useTArray:true}); if(image.width!==2||image.height!==2)throw Error("invalid output");
  let rejected=false;try{await certifyClosureJpeg("data:image/jpeg;base64,QUJD");}catch{rejected=true;}
  if(!rejected)throw Error("non-image was accepted");
});
