import jpeg from "npm:jpeg-js@0.4.4";

export const maxPhotoBytes = 65536;
export const maxEncodedPhoto = 4 * Math.ceil(maxPhotoBytes / 3);

export function fromBase64(text: string) {
  return Uint8Array.from(atob(text), c => c.charCodeAt(0));
}
function toBase64(bytes: Uint8Array) {
  let text = "";
  for (let offset=0; offset<bytes.length; offset+=8192) text+=String.fromCharCode(...bytes.subarray(offset,offset+8192));
  return btoa(text);
}
export function cleanEndpointJpeg(photo: unknown): string {
  if (typeof photo !== "string" || photo.length > maxEncodedPhoto + 23) throw Error("invalid JPEG");
  const encoded = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(photo)?.[1];
  if (!encoded || encoded.length % 4 || encoded.length > maxEncodedPhoto) throw Error("invalid JPEG");
  const bytes = fromBase64(encoded);
  if (bytes.length < 16 || bytes.length > maxPhotoBytes || toBase64(bytes)!==encoded ||
      bytes[0]!==255 || bytes[1]!==216 || bytes[2]!==255 || bytes.at(-2)!==255 || bytes.at(-1)!==217) throw Error("invalid JPEG");
  const image = jpeg.decode(bytes,{useTArray:true,maxResolutionInMP:1,maxMemoryUsageInMB:24,tolerantDecoding:false});
  if (!image.width || !image.height || image.width>1024 || image.height>1024) throw Error("invalid JPEG dimensions");
  // Store a fresh JPEG only, never embedded EXIF/GPS or bytes beyond its image.
  for (const quality of [72,55,40,25]) {
    const clean = jpeg.encode({width:image.width,height:image.height,data:image.data},quality).data;
    if (clean.length >= 16 && clean.length <= maxPhotoBytes) return toBase64(clean);
  }
  throw Error("JPEG exceeds size limit");
}
