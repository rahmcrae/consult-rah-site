// Run with: node --test tests/js/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { bucket, createCounter, optedOut, EVENT_NAMES } from "../../lab/studio/events.js";
import worker, { cleanBatch } from "../../tools/lab-events/worker.js";

test("control values go into coarse buckets only", () => {
  assert.equal(bucket("tempo", 112), "100s");
  assert.equal(bucket("tune", -3), "down");
  assert.equal(bucket("tune", 0), "zero");
  assert.equal(bucket("tone", 0.9), "bright");
  assert.equal(bucket("swing", 0), "off");
  assert.equal(bucket("swing", 30), "heavy");
  assert.equal(bucket("volume", 1), "default");
  assert.equal(bucket("other", 7), "set");
});

test("the counter adds up totals and drains them", () => {
  const c = createCounter();
  c.add("hit", { voice: "kick" }); c.add("hit", { voice: "kick" }); c.add("play");
  assert.equal(c.add("not-an-event"), false);
  const batch = c.drain();
  assert.deepEqual(batch.find((e) => e.voice === "kick"), { name: "hit", voice: "kick", control: "", bucket: "", count: 2 });
  assert.equal(batch.length, 2);
  assert.equal(c.size, 0);
});

test("the counter caps how many different rows a batch can hold", () => {
  const c = createCounter();
  for (let i = 0; i < 100; i += 1) c.add("key", { voice: `N${i}` });
  assert.equal(c.size, 60);
});

test("Do Not Track and Global Privacy Control turn counting off", () => {
  assert.equal(optedOut({ doNotTrack: "1" }), true);
  assert.equal(optedOut({ globalPrivacyControl: true }), true);
  assert.equal(optedOut({ doNotTrack: "unspecified" }), false);
});

test("the Worker keeps clean events and drops the rest", () => {
  assert.equal(cleanBatch(null), null);
  assert.equal(cleanBatch({ page: "elsewhere", events: [] }), null);
  assert.equal(cleanBatch({ page: "lab", events: Array(61).fill({ name: "play", count: 1 }) }), null);
  const out = cleanBatch({ page: "beat-lab", events: [
    { name: "hit", voice: "kick", count: 4 },
    { name: "hack", count: 1 },
    { name: "key", voice: "<script>", count: 1 },
    { name: "play", count: 0 },
    { name: "control", voice: "snare", control: "tune", bucket: "up", count: 2 },
  ] });
  assert.deepEqual(out.map((e) => `${e.name}:${e.voice}:${e.count}`), ["hit:kick:4", "control:snare:2"]);
  assert.ok(EVENT_NAMES.every((n) => cleanBatch({ page: "lab", events: [{ name: n, count: 1 }] }).length === 1));
});

test("the Worker only accepts batches from the site and writes one row per event", async () => {
  const rows = [];
  const env = { LAB_EVENTS: { writeDataPoint: (r) => rows.push(r) } };
  const body = JSON.stringify({ page: "lab", events: [{ name: "key", voice: "D5", count: 3 }] });
  const bad = await worker.fetch(new Request("https://w.test", { method: "POST", body, headers: { Origin: "https://evil.example" } }), env);
  assert.equal(bad.status, 403);
  const ok = await worker.fetch(new Request("https://w.test", { method: "POST", body, headers: { Origin: "https://consult-rah.com" } }), env);
  assert.equal(ok.status, 204);
  assert.deepEqual(rows, [{ indexes: ["key"], blobs: ["key", "lab", "D5", "", ""], doubles: [3] }]);
});
