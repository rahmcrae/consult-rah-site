// Anonymous Lab usage counting. Off unless the page's <meta name="lab-events"> holds an endpoint
// address, and never loaded when the browser sends Do Not Track or Global Privacy Control.
// No cookies, no IDs, no fingerprinting: the page only adds up how many times each thing happened
// and sends those totals in small batches.

export const EVENT_NAMES = ["play", "stop", "hit", "key", "control", "record_start", "record_done", "send"];
const FLUSH_MS = 15000;
const MAX_KEYS = 60;

/** Group a control value into a coarse bucket, so no exact settings are sent. */
export function bucket(control, value) {
  if (control === "tempo") return `${Math.floor(value / 20) * 20}s`;
  if (control === "tune") return value < 0 ? "down" : value > 0 ? "up" : "zero";
  if (control === "reset") return "reset";
  if (control === "swing") return value === 0 ? "off" : value < 20 ? "light" : "heavy";
  if (control === "decay" || control === "volume") return value < 0.9 ? "low" : value > 1.1 ? "high" : "default";
  if (control === "tone") return value < 0.4 ? "dark" : value > 0.6 ? "bright" : "default";
  return "set";
}

/** Adds up events and hands back a batch of totals. */
export function createCounter() {
  let totals = new Map();
  return {
    add(name, fields = {}) {
      if (!EVENT_NAMES.includes(name)) return false;
      const key = [name, fields.voice || "", fields.control || "", fields.bucket || ""].join("|");
      if (!totals.has(key) && totals.size >= MAX_KEYS) return false;
      totals.set(key, (totals.get(key) || 0) + 1);
      return true;
    },
    drain() {
      const events = [...totals].map(([key, count]) => {
        const [name, voice, control, b] = key.split("|");
        return { name, voice, control, bucket: b, count };
      });
      totals = new Map();
      return events;
    },
    get size() { return totals.size; },
  };
}

export function start(url, page) {
  const counter = createCounter();
  const flush = () => {
    if (!counter.size) return;
    const body = JSON.stringify({ page, events: counter.drain() });
    if (!(navigator.sendBeacon && navigator.sendBeacon(url, new Blob([body], { type: "text/plain" })))) {
      fetch(url, { method: "POST", body, keepalive: true, headers: { "Content-Type": "text/plain" } }).catch(() => {});
    }
  };
  const on = (type, fn) => window.addEventListener(type, (e) => fn(e.detail || {}));
  on("beatlab:state", (d) => counter.add(d.playing ? "play" : "stop"));
  on("beatlab:hit", (d) => (d.types || []).forEach((voice) => counter.add("hit", { voice })));
  on("beatlab:control", (d) => counter.add("control", { voice: d.voice, control: d.control, bucket: bucket(d.control, d.value) }));
  on("beatlab:record", (d) => { if (d.state === "start") counter.add("record_start"); if (d.state === "done") counter.add("record_done"); });
  on("beatlab:send", () => counter.add("send"));
  on("lab:key", (d) => counter.add("key", { voice: d.note }));
  setInterval(flush, FLUSH_MS);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
  return { flush, counter };
}

/** True when the visitor's browser asks not to be tracked. */
export function optedOut(nav = navigator) {
  return nav.globalPrivacyControl === true || nav.doNotTrack === "1" || nav.doNotTrack === "yes";
}
