export const DEMO_ACCESS_COOKIE = "tss-demo-access";
export const DEMO_ACCESS_MAX_AGE_SECONDS = 60 * 60 * 8;

const encoder = new TextEncoder();

function hex(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function demoAccessToken(password: string) {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(`treasury-scenario-studio:${password}`)));
}

export function safeEqual(left: string, right: string) {
  const length = Math.max(left.length, right.length);
  let difference = left.length ^ right.length;
  for (let index = 0; index < length; index += 1) {
    difference |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  }
  return difference === 0;
}

async function sessionSignature(password: string, expiresAt: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(`tss-demo-session:v1:${expiresAt}`)));
}

export async function createDemoSession(password: string, now = Date.now()) {
  const expiresAt = String(now + DEMO_ACCESS_MAX_AGE_SECONDS * 1_000);
  return `${expiresAt}.${await sessionSignature(password, expiresAt)}`;
}

export async function verifyDemoSession(token: string, password: string, now = Date.now()) {
  const [expiresAt, signature, extra] = token.split(".");
  if (extra || !expiresAt || !signature || !/^\d+$/.test(expiresAt) || Number(expiresAt) <= now) return false;
  return safeEqual(signature, await sessionSignature(password, expiresAt));
}
