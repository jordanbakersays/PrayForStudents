import { isAdmin } from "../lib/auth.js";

// The only fields someone without the admin password can change.
const OPEN_FIELDS = ["prayedAt", "prayedWeek", "prayedWeekDate", "prayCount", "weekPrayCount", "prayerRequests", "updatedAt"];

export async function onRequest(context) {
  const { request, env } = context;

  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Cache-Control": "no-store, no-cache, must-revalidate",
  };

  if (request.method === "OPTIONS") return new Response(null, { headers });

  if (!env.INTERCEDE_KV) {
    return new Response(JSON.stringify({ error: "KV namespace not bound" }), { status: 500, headers });
  }

  // Get the key from query params (defaults to "people" for roster data)
  const url = new URL(request.url);
  const key = url.searchParams.get("key") || "people";

  // Without this, any stored record could be read or overwritten by name.
  if (key !== "people" && key !== "settings") {
    return new Response(JSON.stringify({ error: "Unknown key" }), { status: 400, headers });
  }
  const admin = await isAdmin(request, env);

  if (request.method === "GET") {
    const data = await env.INTERCEDE_KV.get(key);
    // For settings, return as JSON object. For people, return as array.
    if (key === "settings") {
      if (!data) return new Response("null", { headers });
      const { password: _hidden, ...safe } = JSON.parse(data);
      return new Response(JSON.stringify(safe), { headers });
    }
    return new Response(data || "[]", { headers });
  }

  if (request.method === "POST") {
    const body = await request.text();

    // Handle settings first (before array validation)
    if (key === "settings") {
      if (!admin) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers });
      try {
        const { password: _drop, ...settingsObj } = JSON.parse(body);
        await env.INTERCEDE_KV.put(key, JSON.stringify(settingsObj));
        return new Response(JSON.stringify({ ok: true }), { headers });
      } catch (_e) {
        return new Response(JSON.stringify({ error: "Invalid JSON" }), { status: 400, headers });
      }
    }

    // For people/roster data, validate as array
    let incoming, force;
    try {
      const parsed = JSON.parse(body);
      // Support both plain array and {data, force} envelope
      if (Array.isArray(parsed)) {
        incoming = parsed;
        force = false;
      } else {
        incoming = parsed.data;
        force = parsed.force === true;
      }
      if (!Array.isArray(incoming)) throw new Error("not array");
    } catch (_e) {
      return new Response(JSON.stringify({ error: "Invalid JSON" }), { status: 400, headers });
    }

    // Refuse to store empty — safety net
    if (incoming.length === 0) {
      return new Response(JSON.stringify({ error: "Refusing to store empty data" }), { status: 400, headers });
    }

    if (force && !admin) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers });
    }

    // Force mode: skip merge, write directly (used for deletes)
    if (force) {
      await env.INTERCEDE_KV.put(key, JSON.stringify(incoming));
      return new Response(JSON.stringify({ ok: true, count: incoming.length, forced: true }), { headers });
    }

    // Normal mode: merge person-by-person using updatedAt
    let stored = [];
    try {
      const raw = await env.INTERCEDE_KV.get(key);
      if (raw) stored = JSON.parse(raw);
      if (!Array.isArray(stored)) stored = [];
    } catch (_e) { stored = []; }

    // Not signed in: apply only praying and prayer requests to existing people.
    if (!admin) {
      const sent = Object.fromEntries(incoming.map(p => [p.id, p]));
      const updated = stored.map(s => {
        const p = sent[s.id];
        if (!p || (p.updatedAt || 0) < (s.updatedAt || 0)) return s;
        const next = { ...s };
        for (const f of OPEN_FIELDS) if (f in p) next[f] = p[f];
        return next;
      });
      await env.INTERCEDE_KV.put(key, JSON.stringify(updated));
      return new Response(JSON.stringify({ ok: true, count: updated.length, admin }), { headers });
    }

    const storedMap = Object.fromEntries(stored.map(p => [p.id, p]));
    const incomingMap = Object.fromEntries(incoming.map(p => [p.id, p]));

    // Only merge IDs present in incoming — deleted IDs are intentionally absent
    const merged = incoming.map(p => {
      const s = storedMap[p.id];
      if (!s) return p; // new person
      return (p.updatedAt || 0) >= (s.updatedAt || 0) ? p : s;
    });

    // Also add any IDs from stored that aren't in incoming (added by another device)
    const incomingIds = new Set(incoming.map(p => p.id));
    for (const s of stored) {
      if (!incomingIds.has(s.id)) merged.push(s);
    }

    await env.INTERCEDE_KV.put(key, JSON.stringify(merged));
    return new Response(JSON.stringify({ ok: true, count: merged.length, admin }), { headers });
  }

  return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers });
}
