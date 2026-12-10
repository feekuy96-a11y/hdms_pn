export async function certifyClosureJpeg(dataUrl: string): Promise<string> {
  const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match || match[1].length > 300_000) throw new Error("Invalid closure JPEG");
  const bytes = Uint8Array.from(atob(match[1]), c=>c.charCodeAt(0));
  if (bytes.length < 16 || bytes[0]!==0xff || bytes[1]!==0xd8 ||
      bytes.at(-2)!==0xff || bytes.at(-1)!==0xd9) throw new Error("Invalid closure JPEG");
  const { decode, encode } = await import("npm:jpeg-js@0.4.4");
  const image = decode(bytes,{useTArray:true,maxResolutionInMP:2,maxMemoryUsageInMB:32,tolerantDecoding:false});
  if (image.width>1280 || image.height>1280) throw new Error("Image dimensions too large");
  const clean = encode({width:image.width,height:image.height,data:image.data},74).data;
  if (!clean.length || clean.length>300*1024) throw new Error("Encoded image too large");
  let binary="";
  for(let i=0;i<clean.length;i+=8192)binary+=String.fromCharCode(...clean.subarray(i,i+8192));
  return "data:image/jpeg;base64,"+btoa(binary);
}
