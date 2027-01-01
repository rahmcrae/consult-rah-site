// Lab events: a Cloudflare Worker that receives anonymous Beat Lab usage totals from
// consult-rah.com and writes them to Workers Analytics Engine. Setup: tools/lab-events/SETUP.md.
// Stores no IP address, cookie or ID: only the event name, a few labels and a count.

const ALLOWED_ORIGINS = ["https://consult-rah.com", "https://www.consult-rah.com"];
const NAMES = new Set(["play", "stop", "hit", "key", "control", "record_start", "record_done", "send"]);
const PAGES = new Set(["beat-lab", "lab"]);
const MAX_BODY = 8 * 1024;
const MAX_EVENTS = 60;
const MAX_COUNT = 5000;
const LABEL = /^[A-Za-z0-9#_-]{0,24}$/;

/** Check one batch. Returns the clean events to store, or null when the batch is rejected. */
export function cleanBatch(payload) {
  if (!payload || typeof payload !== "object" || !PAGES.has(payload.page) || !Array.isArray(payload.events)) return null;
  if (payload.events.length > MAX_EVENTS) return null;
  const out = [];
  for (const e of payload.events) {
    if (!e || !NAMES.has(e.name)) continue;
    const labels = [e.voice || "", e.control || "", e.bucket || ""];
    if (!labels.every((l) => typeof l === "string" && LABEL.test(l))) continue;
    const count = Math.floor(Number(e.count));
    if (!(count >= 1 && count <= MAX_COUNT)) continue;
    out.push({ name: e.name, voice: labels[0], control: labels[1], bucket: labels[2], count });
  }
  return out;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const cors = { "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0], "Vary": "Origin" };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...cors, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type" } });
    if (request.method !== "POST") return new Response("Lab events", { status: 200, headers: cors });
    if (!ALLOWED_ORIGINS.includes(origin)) return new Response(null, { status: 403, headers: cors });
    const text = await request.text();
    if (text.length > MAX_BODY) return new Response(null, { status: 413, headers: cors });
    let payload;
    try { payload = JSON.parse(text); } catch { return new Response(null, { status: 400, headers: cors }); }
    const events = cleanBatch(payload);
    if (!events) return new Response(null, { status: 400, headers: cors });
    for (const e of events) {
      env.LAB_EVENTS.writeDataPoint({
        indexes: [e.name],
        blobs: [e.name, payload.page, e.voice, e.control, e.bucket],
        doubles: [e.count],
      });
    }
    return new Response(null, { status: 204, headers: cors });
  },
};
