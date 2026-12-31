// Beat Lab studio: visuals that follow the drum kit, a 20-second recorder and an optional Send.
// Loaded by drum-machine.html only after the first press of Play, so the page stays light.
// No libraries, no microphone: everything listens to the drum kit's own output node.

export const MAX_SECONDS = 20;
export const MAX_BYTES = 8 * 1024 * 1024;
const COOLDOWN_MS = 60 * 1000;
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

/** Average loudness (0 to 1) of the low, mid and high thirds of a byte frequency array. */
export function bandLevels(freq) {
  const n = freq.length;
  const avg = (from, to) => {
    let sum = 0;
    for (let i = from; i < to; i += 1) sum += freq[i];
    return to > from ? sum / (to - from) / 255 : 0;
  };
  // Drums live low: give the bass band the bottom 8% of bins, where kicks sit.
  const low = Math.max(1, Math.round(n * 0.08));
  const mid = Math.max(low + 1, Math.round(n * 0.35));
  return { low: avg(0, low), mid: avg(low, mid), high: avg(mid, n) };
}

export function clipName(date, mimeType) {
  const pad = (v) => String(v).padStart(2, "0");
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
  return `beat-lab-${stamp}.${extensionFor(mimeType)}`;
}

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] || "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* private mode: fine */ } },
};

/** Wire the studio panel to the drum kit. `audio` is { context, output, playing }. */
export function mount(audio, root) {
  const { context, output } = audio;
  const $ = (sel) => root.querySelector(sel);
  const canvas = $("#viz");
  const g = canvas.getContext("2d");
  const calmButton = $("#calmButton");
  const recordButton = $("#recordButton");
  const recStatus = $("#recStatus");
  const clipPanel = $("#clipPanel");
  const clipVideo = $("#clipVideo");
  const downloadLink = $("#downloadLink");
  const discardButton = $("#discardButton");
  const sendForm = $("#sendForm");
  const sendButton = $("#sendButton");
  const sendStatus = $("#sendStatus");
  const sendUrl = (root.dataset.sendUrl || "").trim();

  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = 0.75;
  output.connect(analyser);
  const freq = new Uint8Array(analyser.frequencyBinCount);

  const prefersCalm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let calm = prefersCalm;
  let playing = Boolean(audio.playing);
  let frame = 0;
  let lastDraw = 0;
  let pulse = 0;
  let hue = 0;
  let width = 0;
  let height = 0;
  let recorder = null;

  const setCalm = (on) => {
    calm = on;
    calmButton.setAttribute("aria-pressed", String(on));
    draw(performance.now());
  };
  setCalm(calm);
  calmButton.addEventListener("click", () => setCalm(!calm));

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw(performance.now());
  };
  const sizer = new ResizeObserver(resize);
  sizer.observe(canvas);

  function draw(now) {
    if (!width || !height) return;
    analyser.getByteFrequencyData(freq);
    const { low, mid, high } = bandLevels(freq);
    g.fillStyle = "#11120f";
    g.fillRect(0, 0, width, height);

    if (calm) {
      // Calm mode: three soft level bars, no movement across the screen and no flashing.
      const levels = [[low, "#d3f36b"], [mid, "#ff9568"], [high, "#f0efe5"]];
      const barW = Math.min(90, width / 6);
      levels.forEach(([level, color], i) => {
        const x = width / 2 + (i - 1) * barW * 1.6 - barW / 2;
        const h = Math.max(4, level * (height - 40));
        g.globalAlpha = 0.85;
        g.fillStyle = color;
        g.fillRect(x, height - 20 - h, barW, h);
      });
      g.globalAlpha = 1;
      return;
    }

    // Full mode: a ring of bars around a center that breathes with the kick.
    // Rise and fall smoothly so the center never strobes, even at fast tempos.
    pulse += (low - pulse) * (low > pulse ? 0.35 : 0.08);
    hue = (hue + 0.15 + high * 0.6) % 360;
    const cx = width / 2;
    const cy = height / 2;
    const base = Math.min(width, height) * (0.16 + pulse * 0.1);
    const bars = 96;
    const step = Math.floor(freq.length * 0.7 / bars);
    g.lineCap = "round";
    g.lineWidth = Math.max(2, Math.min(width, height) / 140);
    for (let i = 0; i < bars; i += 1) {
      const v = freq[i * step] / 255;
      const angle = (i / bars) * Math.PI * 2 - Math.PI / 2;
      const len = 6 + v * Math.min(width, height) * 0.28;
      g.strokeStyle = `hsl(${(hue + i * 2.2) % 360} 85% ${55 + v * 20}%)`;
      g.beginPath();
      g.moveTo(cx + Math.cos(angle) * base, cy + Math.sin(angle) * base);
      g.lineTo(cx + Math.cos(angle) * (base + len), cy + Math.sin(angle) * (base + len));
      g.stroke();
    }
    g.fillStyle = `rgba(211, 243, 107, ${0.12 + pulse * 0.3})`;
    g.beginPath();
    g.arc(cx, cy, base * 0.82, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = `rgba(255, 149, 104, ${0.25 + mid * 0.6})`;
    g.lineWidth = 2;
    g.beginPath();
    g.arc(cx, cy, base * (1.6 + pulse * 0.5), 0, Math.PI * 2);
    g.stroke();
  }

  // Draw at up to 60 fps in full mode and 12 fps in calm mode; stop the loop a moment after the beat stops.
  let idleSince = 0;
  const loop = (now) => {
    const gap = calm ? 1000 / 12 : 0;
    if (now - lastDraw >= gap) { draw(now); lastDraw = now; }
    if (!playing && !recorder) {
      idleSince = idleSince || now;
      if (now - idleSince > 1500) { frame = 0; return; }
    } else {
      idleSince = 0;
    }
    frame = requestAnimationFrame(loop);
  };
  const wake = () => { if (!frame) frame = requestAnimationFrame(loop); };
  window.addEventListener("beatlab:state", (e) => { playing = Boolean(e.detail && e.detail.playing); wake(); });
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
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 1_500_000, audioBitsPerSecond: 128_000 });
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
    recordButton.textContent = "■ Stop";
    recordButton.setAttribute("aria-pressed", "true");
    say(`Recording. It stops by itself after ${MAX_SECONDS} seconds.`);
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
    sendForm.hidden = !sendUrl;
    sendStatus.textContent = "";
    sendButton.disabled = false;
    const mb = (blob.size / 1024 / 1024).toFixed(1);
    say(`Clip ready: ${mb} MB. Watch it, download it${sendUrl ? " or send it" : ""}.`);
  }

  function discardClip() {
    if (clip) URL.revokeObjectURL(clipVideo.src);
    clip = null;
    clipVideo.removeAttribute("src");
    clipPanel.hidden = true;
  }

  recordButton.addEventListener("click", () => {
    if (recorder) recorder.stop();
    else startRecording();
  });
  discardButton.addEventListener("click", () => { discardClip(); say(`Ready to record up to ${MAX_SECONDS} seconds.`); });

  // Send: posts the clip to Rah's Google Apps Script inbox, which saves it to a Drive folder.
  // Sent as text/plain JSON so the browser skips the CORS preflight Apps Script can't answer.
  sendForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!clip || !sendUrl) return;
    const form = new FormData(sendForm);
    if (!form.get("consent")) { sendStatus.textContent = "Please tick the box first."; return; }
    if (clip.blob.size > MAX_BYTES) { sendStatus.textContent = "This clip is too large to send. Try a shorter one."; return; }
    const last = Number(store.get("beatlab:lastSend") || 0);
    if (Date.now() - last < COOLDOWN_MS) { sendStatus.textContent = "Thanks! Please wait a minute before sending another."; return; }
    let clientId = store.get("beatlab:client");
    if (!clientId) { clientId = Math.random().toString(36).slice(2, 12); store.set("beatlab:client", clientId); }
    sendButton.disabled = true;
    sendStatus.textContent = "Sending…";
    try {
      const body = JSON.stringify({
        clip: await blobToBase64(clip.blob),
        type: clip.type,
        name: clip.name,
        consent: true,
        website: String(form.get("website") || ""),
        client: clientId,
      });
      const res = await fetch(sendUrl, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      store.set("beatlab:lastSend", String(Date.now()));
      sendStatus.textContent = "Sent. Thank you! Rah reviews every clip before anything is shown.";
    } catch (err) {
      sendButton.disabled = false;
      sendStatus.textContent = "That didn't go through. You can try again, or download the clip instead.";
      console.error("Send failed:", err);
    }
  });

  return { analyser, setCalm };
}
