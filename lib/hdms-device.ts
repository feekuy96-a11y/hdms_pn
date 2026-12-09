type Device = { publicKey: string; privateKey: CryptoKey };
type Grant = { token: string; deadline: number };
let grant: Grant | undefined;
let pending: Promise<string> | undefined;

const encode = (value: string) => new TextEncoder().encode(value);
const base64url = (value: Uint8Array) => btoa(String.fromCharCode(...value)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");

function openDeviceStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("hdms-pn-owner-device-v1", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("device");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

async function device(): Promise<Device | undefined> {
  const db = await openDeviceStore();
  try {
    return await new Promise((resolve, reject) => {
      const read = db.transaction("device").objectStore("device").get("owner");
      read.onerror = () => reject(read.error);
      read.onsuccess = () => resolve(read.result);
    });
  } finally {
    db.close();
  }
}

export async function createHdmsDeviceCode(): Promise<string> {
  const existing = await device();
  if (existing) return existing.publicKey;
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  const publicKey = base64url(new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey)));
  const db = await openDeviceStore();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction("device", "readwrite");
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
      transaction.objectStore("device").add({ publicKey, privateKey: keys.privateKey }, "owner");
    });
    return publicKey;
  } catch (error) {
    const winningDevice = await device();
    if (winningDevice) return winningDevice.publicKey;
    throw error;
  } finally {
    db.close();
  }
}

async function request(action: string, args: string[]) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("ยังไม่ได้ตั้งค่าการเชื่อมต่อ Supabase");
  const result = await fetch(`${url}/functions/v1/hdms-api`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key },
    body: JSON.stringify({ action, args }),
    signal: AbortSignal.timeout(10000),
  });
  if (!result.ok) throw new Error(result.status === 403 ? "เบราว์เซอร์นี้ยังไม่ได้รับการอนุมัติ" : "ระบบผูกเบราว์เซอร์ยังใช้งานไม่ได้");
  return result.json();
}

export function hdmsDeviceToken(): Promise<string> {
  if (grant && grant.deadline > Date.now()) return Promise.resolve(grant.token);
  if (pending) return pending;
  pending = (async () => {
    const bound = await device();
    if (!bound) throw new Error("ยังไม่ได้ผูกเบราว์เซอร์นี้");
    const keyHash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", encode(bound.publicKey))), (b) => b.toString(16).padStart(2, "0")).join("");
    const { nonce } = await request("deviceChallengeAction", [keyHash]);
    const message = encode(JSON.stringify(["HDMS-PN/device/v1", location.origin, keyHash, nonce]));
    const signature = base64url(new Uint8Array(await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"}, bound.privateKey, message)));
    const { token, expiresIn } = await request("deviceSessionAction", [keyHash, nonce, signature]);
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token) || expiresIn !== 600) throw new Error("ยืนยันเบราว์เซอร์ไม่สำเร็จ");
    grant = { token, deadline: Date.now() + 590000 };
    return token;
  })().finally(() => { pending = undefined; });
  return pending;
}
