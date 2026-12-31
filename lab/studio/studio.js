// Beat Lab studio: visuals and readouts that follow the drum kit, a 20-second recorder and an optional Send.
// Loaded by drum-machine.html only after the first press of Play, so the page stays light.
// No libraries, no microphone: everything listens to the drum kit's own output node.
import { createVisuals } from "./visuals.js";
import { wireSend } from "./send.js";

export const MAX_SECONDS = 20;
const MIME_TYPES = [
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
  "video/mp4;codecs=avc1,mp4a",
  "video/mp4",
];

/** First recording format this browser supports, or "" when it can't record video. */
export function pickMimeType(isSupported) {
  return MIME_TYPES.find((type) => isSupported(type)) || "";
}

export function extensionFor(mimeType) {
  return mimeType.startsWith("video/mp4") ? "mp4" : "webm";
}

export function clipName(date, mimeType) {
  const pad = (v) => String(v).padStart(2, "0");
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
  return `beat-lab-${stamp}.${extensionFor(mimeType)}`;
}

/** Wire the studio panel to the drum kit. `audio` is { context, output, playing }. */
export function mount(audio, root) {
  const { context, output } = audio;
  const $ = (sel) => root.querySelector(sel);
  const canvas = $("#viz");
  const calmButton = $("#calmButton");
  const recordButton = $("#recordButton");
  const recStatus = $("#recStatus");
  const clipPanel = $("#clipPanel");
  const clipVideo = $("#clipVideo");
  const downloadLink = $("#downloadLink");
  const discardButton = $("#discardButton");

  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = 0.75;
  output.connect(analyser);
  const visuals = createVisuals(canvas, analyser);
  wireSend(root);

  let calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let playing = Boolean(audio.playing);
  let recorder = null;
  let frame = 0;
  let lastDraw = 0;
  let idleSince = 0;

  const draw = (now) => (calm ? visuals.calmFrame(now, context.currentTime) : visuals.frame(now, context.currentTime));
  const setCalm = (on) => {
    calm = on;
    calmButton.setAttribute("aria-pressed", String(on));
    draw(performance.now());
  };
  calmButton.addEventListener("click", () => setCalm(!calm));
  new ResizeObserver(() => { visuals.resize(); draw(performance.now()); }).observe(canvas);
  calmButton.setAttribute("aria-pressed", String(calm));

  // Up to 60 fps in full mode, 12 fps in calm mode. The loop stops a moment after the beat stops,
  // and the browser pauses it on its own when the tab is hidden.
  const loop = (now) => {
    if (now - lastDraw >= (calm ? 1000 / 12 : 0)) { draw(now); lastDraw = now; }
    if (!playing && !recorder) {
      idleSince = idleSince || now;
      if (now - idleSince > 2000) { frame = 0; return; }
    } else {
      idleSince = 0;
    }
    frame = requestAnimationFrame(loop);
  };
  const wake = () => { if (!frame) frame = requestAnimationFrame(loop); };
  window.addEventListener("beatlab:state", (e) => { playing = Boolean(e.detail && e.detail.playing); wake(); });
  window.addEventListener("beatlab:hit", (e) => { visuals.hit(e.detail); wake(); });
  wake();

  // Recording: the canvas picture plus the kit's sound, mixed in the browser. No screen-share prompt.
  const mimeType = typeof MediaRecorder === "undefined" || !canvas.captureStream
    ? "" : pickMimeType((t) => MediaRecorder.isTypeSupported(t));
  let chunks = [];
  let clip = null;
  let tick = 0;
  let autoStop = 0;
  const say = (text) => { recStatus.textContent = text; };

  if (!mimeType) {
    recordButton.disabled = true;
    say("Recording isn't available in this browser, but the visuals still work.");
  } else {
    recordButton.disabled = false;
    say(`Ready to record up to ${MAX_SECONDS} seconds.`);
  }
  const mixDestination = mimeType ? context.createMediaStreamDestination() : null;
  if (mixDestination) output.connect(mixDestination);

  function startRecording() {
    if (!playing) window.dispatchEvent(new CustomEvent("beatlab:play-request"));
    discardClip();
    const stream = new MediaStream([
      ...canvas.captureStream(30).getVideoTracks(),
      ...mixDestination.stream.getAudioTracks(),
    ]);
    chunks = [];
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_000_000, audioBitsPerSecond: 128_000 });
    recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      stream.getVideoTracks().forEach((t) => t.stop());
      clearInterval(tick);
      clearTimeout(autoStop);
      const blob = new Blob(chunks, { type: mimeType.split(";")[0] });
      recorder = null;
      recordButton.textContent = "● Record";
      recordButton.setAttribute("aria-pressed", "false");
      showClip(blob);
    };
    const started = performance.now();
    recorder.start(1000);
    wake();
    recordButton.textContent = `■ Stop (${MAX_SECONDS}s)`;
    recordButton.setAttribute("aria-pressed", "true");
    say(`Recording. It stops by itself after ${MAX_SECONDS} seconds.`);
    window.dispatchEvent(new CustomEvent("beatlab:record", { detail: { state: "start" } }));
    tick = setInterval(() => {
      const left = Math.max(0, MAX_SECONDS - Math.floor((performance.now() - started) / 1000));
      recordButton.textContent = `■ Stop (${left}s)`;
    }, 250);
    autoStop = setTimeout(() => { if (recorder && recorder.state !== "inactive") recorder.stop(); }, MAX_SECONDS * 1000);
  }

  function showClip(blob) {
    clip = { blob, name: clipName(new Date(), mimeType), type: blob.type };
    const url = URL.createObjectURL(blob);
    clipVideo.src = url;
    downloadLink.href = url;
    downloadLink.download = clip.name;
    clipPanel.hidden = false;
    say(`Clip ready: ${(blob.size / 1024 / 1024).toFixed(1)} MB. Watch it${root.dataset.sendUrl ? ", download it or send it" : " or download it"}.`);
    window.dispatchEvent(new CustomEvent("beatlab:record", { detail: { state: "done", clip } }));
  }

  function discardClip() {
    if (clip) URL.revokeObjectURL(clipVideo.src);
    clip = null;
    clipVideo.removeAttribute("src");
    clipPanel.hidden = true;
    window.dispatchEvent(new CustomEvent("beatlab:record", { detail: { state: "discard" } }));
  }

  recordButton.addEventListener("click", () => { if (recorder) recorder.stop(); else startRecording(); });
  discardButton.addEventListener("click", () => { discardClip(); say(`Ready to record up to ${MAX_SECONDS} seconds.`); });

  return { analyser, setCalm, getClip: () => clip };
}
