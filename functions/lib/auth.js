// Admin sign-in helpers. The password lives only in the ADMIN_PASSWORD secret.
const enc = new TextEncoder();
export const TOKEN_TTL = 86400000; // 24 hours

async function hmac(secret, text) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(text));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export async function makeToken(env) {
  const expires = Date.now() + TOKEN_TTL;
  return `${expires}.${await hmac(env.ADMIN_PASSWORD, "admin:" + expires)}`;
}

export async function isAdmin(request, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
  const [expires, sig] = token.split(".");
  if (!sig || !(Number(expires) > Date.now())) return false;
  return sig === await hmac(env.ADMIN_PASSWORD, "admin:" + expires);
}
