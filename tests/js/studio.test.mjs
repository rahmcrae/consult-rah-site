// Run with: node --test tests/js/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { pickMimeType, extensionFor, clipName, MAX_SECONDS } from "../../lab/studio/studio.js";
import { burstSize, toDb, headline, VOICES, MAX_PARTICLES } from "../../lab/studio/visuals.js";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { MAX_BYTES } from "../../lab/studio/send.js";

test("picks the first supported recording format", () => {
  assert.equal(pickMimeType((t) => t.startsWith("video/webm;codecs=vp8")), "video/webm;codecs=vp8,opus");
  assert.equal(pickMimeType((t) => t === "video/mp4"), "video/mp4");
  assert.equal(pickMimeType(() => false), "");
});

test("names clips by date with the right extension", () => {
  const d = new Date(2026, 11, 31, 9, 5);
  assert.equal(clipName(d, "video/webm;codecs=vp9,opus"), "beat-lab-20261231-0905.webm");
  assert.equal(clipName(d, "video/mp4"), "beat-lab-20261231-0905.mp4");
  assert.equal(extensionFor("video/mp4;codecs=avc1,mp4a"), "mp4");
});

test("recordings stop at 20 seconds", () => {
  assert.equal(MAX_SECONDS, 20);
});

test("particle bursts never overflow the pool", () => {
  assert.equal(burstSize(["kick"], 1000), VOICES.kick.count);
  assert.equal(burstSize(["kick", "snare"], 10), 10);
  assert.equal(burstSize(["kick"], 0), 0);
  assert.equal(burstSize(["nope"], 50), 0);
  assert.ok(burstSize(["kick"], 1000, true) < VOICES.kick.count);
  assert.ok(MAX_PARTICLES <= 500);
});

test("readouts name the loudest sound and show decibels", () => {
  assert.equal(headline(["hat", "kick"]), "kick");
  assert.equal(headline(["hat", "clap"]), "clap");
  assert.equal(headline([]), "");
  assert.equal(toDb(1), 0);
  assert.equal(Math.round(toDb(0.5)), -6);
  assert.equal(toDb(0), -60);
});

test("every drum voice in the kit has a look and a label", () => {
  for (const t of ["kick", "snare", "hat", "openHat", "clap", "rim"]) {
    assert.ok(VOICES[t] && VOICES[t].label && VOICES[t].color, t);
  }
});

test("send cap matches the inbox", () => {
  assert.equal(MAX_BYTES, 8 * 1024 * 1024);
});

// Apps Script inbox: load Code.gs with small stand-ins for Google's services.
function loadInbox() {
  const code = readFileSync(new URL("../../tools/beat-inbox/Code.gs", import.meta.url), "utf8");
  const ctx = {
    Utilities: { base64Decode: (s) => Array.from(Buffer.from(s, "base64")).map((b) => (b > 127 ? b - 256 : b)) },
    console,
  };
  vm.runInNewContext(code, ctx);
  return ctx;
}
const cache = (seed = {}) => ({ store: { ...seed }, get(k) { return this.store[k] ?? null; }, put(k, v) { this.store[k] = v; } });
const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]).toString("base64");
const mp4 = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]).toString("base64");
const ok = { clip: webm, type: "video/webm", consent: true, website: "", client: "abc123" };

test("inbox accepts a real webm or mp4 clip", () => {
  const { validate_ } = loadInbox();
  assert.equal(validate_(ok, cache()).ok, true);
  const r = validate_({ ...ok, clip: mp4, type: "video/mp4" }, cache());
  assert.equal(r.ok, true);
  assert.equal(r.ext, "mp4");
});

test("inbox rejects bots, missing consent, wrong types and fake files", () => {
  const { validate_ } = loadInbox();
  const err = (p, c = cache()) => validate_(p, c).error;
  assert.equal(err({ ...ok, website: "spam.example" }), "rejected");
  assert.equal(err({ ...ok, consent: false }), "consent required");
  assert.equal(err({ ...ok, type: "image/png" }), "unsupported type");
  assert.equal(err({ ...ok, clip: "" }), "no clip");
  assert.equal(err({ ...ok, clip: Buffer.from("hello world!").toString("base64") }), "not a video");
  assert.equal(err({ ...ok, clip: "A".repeat(12 * 1024 * 1024) }), "too large");
  assert.equal(err(null), "bad request");
});

test("inbox rate limits overall and per browser", () => {
  const { validate_, countUpload_ } = loadInbox();
  assert.equal(validate_(ok, cache({ "uploads:all": "30" })).error, "busy");
  const c = cache();
  for (let i = 0; i < 3; i += 1) countUpload_(c, "abc123");
  assert.equal(validate_(ok, c).error, "slow down");
  assert.equal(validate_({ ...ok, client: "other" }, c).ok, true);
});
