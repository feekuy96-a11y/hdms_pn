// Web Crypto only: works in the private Worker without Node compatibility mode.
export const utf8 = value => new TextEncoder().encode(value);
export const b64 = bytes => btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""))
  .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export function unb64(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("invalid_encoded_bytes");
  const bytes = Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  if (b64(bytes) !== value) throw new Error("invalid_encoded_bytes");
  return bytes;
}
export const digest = async value => b64(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(value))));
export const random = size => crypto.getRandomValues(new Uint8Array(size));
export function concat(parts) {
  const bytes = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  return bytes;
}
export const hmacKey = bytes => crypto.subtle.importKey("raw", bytes, { name:"HMAC", hash:"SHA-256" }, false, ["sign","verify"]);
export const hmac = async (key, value) => b64(new Uint8Array(await crypto.subtle.sign("HMAC", await key, utf8(value))));
