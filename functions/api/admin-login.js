import { makeToken } from "../lib/auth.js";

export async function onRequest({ request, env }) {
  const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
    status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!env.ADMIN_PASSWORD) return json({ error: "ADMIN_PASSWORD isn't set in Cloudflare yet." }, 500);

  let password = "";
  try { password = (await request.json()).password || ""; } catch (_e) {}
  if (password !== env.ADMIN_PASSWORD) {
    await new Promise(r => setTimeout(r, 1000)); // slows down guessing
    return json({ error: "Incorrect password." }, 401);
  }
  return json({ token: await makeToken(env) });
}
