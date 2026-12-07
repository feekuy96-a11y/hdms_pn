import jpeg from "npm:jpeg-js@0.4.4";
import { cleanEndpointJpeg } from "../../supabase/functions/_shared/endpoint-jpeg.ts";

function data(bytes: Uint8Array) {
  return "data:image/jpeg;base64," + btoa(Array.from(bytes, v => String.fromCharCode(v)).join(""));
}
function fixture(width = 2, height = 3) {
  return jpeg.encode({width,height,data:new Uint8Array(width*height*4).fill(200)},78).data;
}
function rejected(input: unknown) {
  try { cleanEndpointJpeg(input); } catch { return; }
  throw Error("Expected rejection");
}

Deno.test("clean JPEG retains dimensions but not input metadata", () => {
  const original = fixture();
  const privateComment = "synthetic-metadata-marker";
  const comment = [255,254,0,privateComment.length+2,...new TextEncoder().encode(privateComment)];
  const input = Uint8Array.from([...original.subarray(0,2),...comment,...original.subarray(2)]);
  const cleaned = atob(cleanEndpointJpeg(data(input)));
  const {width,height} = jpeg.decode(Uint8Array.from(cleaned, c => c.charCodeAt(0)));
  if (cleaned.includes(privateComment) || width !== 2 || height !== 3) throw Error("Incorrect clean image");
});

Deno.test("rejects unsupported image types, invalid bytes, and oversized inputs", () => {
  const valid = data(fixture());
  for (const input of [null,"", valid.replace("image/jpeg","image/png"),
    "data:image/jpeg;base64,"+"A".repeat(87400), data(fixture().subarray(0,32)),
    data(fixture(1025,1))]) rejected(input);
});
