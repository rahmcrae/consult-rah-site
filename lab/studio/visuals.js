// Beat Lab visuals, drawn on one canvas so recordings capture everything you see.
// Inspired by three references Rah shared: big sequencer readouts and a playhead, studio level meters,
// and thin, precise polar geometry with particles. Palette: warm and bold, in an Afrofuturist spirit.
// Canvas 2D only, no libraries.

export const PALETTE = {
  night: "#0e0b16",
  gold: "#f5b83d",
  orange: "#ff7a1a",
  magenta: "#e83f6f",
  teal: "#2ec4b6",
  violet: "#9d4edd",
  cream: "#fff3d6",
  dim: "rgba(255, 243, 214, 0.55)",
};

// How each drum voice looks and reads when it hits.
export const VOICES = {
  kick:    { label: "KICK",     color: PALETTE.gold,    count: 26, speed: 3.4, size: 3.0, wave: true },
  snare:   { label: "SNARE",    color: PALETTE.magenta, count: 22, speed: 4.2, size: 2.6 },
  clap:    { label: "CLAP",     color: PALETTE.orange,  count: 18, speed: 3.6, size: 2.4 },
  hat:     { label: "HAT",      color: PALETTE.teal,    count: 5,  speed: 1.8, size: 1.6 },
  openHat: { label: "OPEN HAT", color: PALETTE.violet,  count: 12, speed: 2.2, size: 2.0 },
  rim:     { label: "RIM",      color: PALETTE.cream,   count: 6,  speed: 2.8, size: 2.2, shard: true },
};

export const MAX_PARTICLES = 420;
const HISTORY = 120;

/** Particles to emit for a set of voices, capped so the pool never overflows. */
export function burstSize(types, free, small = false) {
  let total = 0;
  for (const t of types) total += (VOICES[t] ? VOICES[t].count : 0);
  if (small) total = Math.ceil(total * 0.6);
  return Math.max(0, Math.min(total, free));
}

/** Level (0 to 1) as decibels for a meter readout, floored at -60. */
export function toDb(level) {
  return level <= 0.001 ? -60 : Math.max(-60, 20 * Math.log10(level));
}

/** Loudest voice in a hit, so the big readout names what you hear. */
export function headline(types) {
  const order = ["kick", "snare", "clap", "openHat", "rim", "hat"];
  return order.find((t) => types.includes(t)) || "";
}

export function createVisuals(canvas, analyser) {
  const g = canvas.getContext("2d");
  const freq = new Uint8Array(analyser.frequencyBinCount);
  const wave = new Uint8Array(analyser.fftSize);
  const parts = [];
  const rings = [];
  const queue = [];
  const history = new Float32Array(HISTORY);
  let head = 0;
  let width = 0, height = 0, small = false;
  let spin = 0, pulse = 0, step = -1, stepGlow = 0;
  let label = "READY", labelColor = PALETTE.cream, labelGlow = 0;
  let bpm = 112, swing = 0;
  const meters = { low: 0, mid: 0, high: 0 };
  const sans = 'Inter, "Segoe UI", ui-sans-serif, system-ui, sans-serif';
  const mono = '"SFMono-Regular", Consolas, "Liberation Mono", monospace';

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = canvas.clientWidth; height = canvas.clientHeight;
    small = width < 560;
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = PALETTE.night; g.fillRect(0, 0, width, height);
  }

  function hit(detail) { queue.push(detail); }

  function fire({ types = [], step: s = -1, bpm: b, swing: sw }) {
    if (typeof b === "number") bpm = b;
    if (typeof sw === "number") swing = sw;
    if (s >= 0) { step = s; stepGlow = 1; }
    const top = headline(types);
    if (top) { label = VOICES[top].label; labelColor = VOICES[top].color; labelGlow = 1; }
    const { cx, cy, R } = stage();
    let budget = burstSize(types, MAX_PARTICLES - parts.length, small);
    for (const t of types) {
      const v = VOICES[t];
      if (!v || budget <= 0) continue;
      if (v.wave) { rings.push({ r: R * 0.3, a: 0.6 }); pulse = 1; }
      const fromClock = t === "hat" || t === "openHat";
      const ang = ((step < 0 ? 0 : step) / 16) * Math.PI * 2 - Math.PI / 2;
      const ox = fromClock ? cx + Math.cos(ang) * R : cx;
      const oy = fromClock ? cy + Math.sin(ang) * R : cy;
      const n = Math.min(budget, small ? Math.ceil(v.count * 0.6) : v.count);
      budget -= n;
      for (let i = 0; i < n; i += 1) {
        const a = fromClock ? ang + (Math.random() - 0.5) * 1.4 : (i / n) * Math.PI * 2 + Math.random() * 0.3;
        const sp = v.speed * (0.6 + Math.random() * 0.8) * (small ? 0.75 : 1);
        parts.push({ x: ox, y: oy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1,
          decay: 0.012 + Math.random() * 0.018, size: v.size * (0.7 + Math.random() * 0.6),
          color: v.color, shard: Boolean(v.shard), rot: Math.random() * 6.28 });
      }
    }
  }

  // Layout: readouts across the top, geometry in the middle, waveform bars along the bottom, meters on the right.
  function stage() {
    const top = small ? 70 : 96, bottom = small ? 46 : 64;
    const right = small ? 0 : 96;
    const cx = (width - right) / 2 + (small ? 0 : 8);
    const cy = top + (height - top - bottom) / 2;
    const R = Math.min(width - right, height - top - bottom) * 0.42;
    return { cx, cy, R, top, bottom, right };
  }

  function levels() {
    analyser.getByteFrequencyData(freq);
    const n = freq.length;
    const avg = (a, b) => { let s = 0; for (let i = a; i < b; i += 1) s += freq[i]; return s / (b - a) / 255; };
    return { low: avg(0, Math.round(n * 0.08)), mid: avg(Math.round(n * 0.08), Math.round(n * 0.35)), high: avg(Math.round(n * 0.35), n) };
  }

  function readouts(calm) {
    const pad = small ? 14 : 22;
    g.textBaseline = "alphabetic";
    // Big name of what's playing.
    g.font = `800 ${small ? 30 : 46}px ${sans}`;
    g.fillStyle = labelColor;
    g.globalAlpha = calm ? 1 : 0.75 + labelGlow * 0.25;
    g.fillText(label, pad, pad + (small ? 28 : 42));
    g.globalAlpha = 1;
    // Step, swing and tempo, small and precise.
    g.font = `600 ${small ? 11 : 13}px ${mono}`;
    g.fillStyle = PALETTE.dim;
    const stepText = step < 0 ? "--" : String(step + 1).padStart(2, "0");
    g.fillText(`STEP ${stepText}/16   SWING ${swing}%`, pad, pad + (small ? 48 : 68));
    g.textAlign = "right";
    g.font = `300 ${small ? 30 : 46}px ${sans}`;
    g.fillStyle = PALETTE.cream;
    g.fillText(String(bpm), width - pad, pad + (small ? 28 : 42));
    g.font = `600 ${small ? 11 : 13}px ${mono}`;
    g.fillStyle = PALETTE.dim;
    g.fillText("BPM", width - pad, pad + (small ? 48 : 68));
    g.textAlign = "left";
  }

  function meterColumn(x0, top, h, lv) {
    // Three studio-style meters with dB readouts: low, mid, high.
    const items = [["LOW", lv.low, PALETTE.gold], ["MID", lv.mid, PALETTE.magenta], ["HIGH", lv.high, PALETTE.teal]];
    const w = 16, gap = 12;
    g.font = `600 10px ${mono}`;
    items.forEach(([name, level, color], i) => {
      meters[name.toLowerCase()] = Math.max(level, meters[name.toLowerCase()] * 0.94);
      const x = x0 + i * (w + gap);
      g.fillStyle = "rgba(255, 243, 214, 0.08)";
      g.fillRect(x, top, w, h);
      const segs = 24, segH = h / segs;
      const lit = Math.round(meters[name.toLowerCase()] * segs);
      for (let k = 0; k < lit; k += 1) {
        g.fillStyle = k > segs * 0.85 ? PALETTE.magenta : color;
        g.fillRect(x + 2, top + h - (k + 1) * segH + 1, w - 4, segH - 2);
      }
      g.fillStyle = PALETTE.dim;
      g.textAlign = "center";
      g.fillText(name, x + w / 2, top + h + 14);
      g.fillText(toDb(level).toFixed(0), x + w / 2, top - 6);
    });
    g.textAlign = "left";
  }

  function frame(now, audioTime) {
    if (!width) return;
    while (queue.length && queue[0].time <= audioTime + 0.01) fire(queue.shift());
    if (queue.length > 64) queue.splice(0, queue.length - 64);

    const lv = levels();
    analyser.getByteTimeDomainData(wave);
    let peak = 0;
    for (let i = 0; i < wave.length; i += 4) peak = Math.max(peak, Math.abs(wave[i] - 128) / 128);
    history[head] = peak; head = (head + 1) % HISTORY;
    pulse = Math.max(pulse * 0.9, lv.low * 0.8);
    spin += 0.002 + lv.low * 0.012;
    stepGlow *= 0.9; labelGlow *= 0.92;

    const { cx, cy, R, top, bottom, right } = stage();

    // Trails: fade the last frame instead of clearing it.
    g.globalCompositeOperation = "source-over";
    g.fillStyle = "rgba(14, 11, 22, 0.3)";
    g.fillRect(0, 0, width, height);

    // Thin polar geometry: two rose curves that open up with the kick and turn with the groove.
    const k1 = 5 + (step >= 0 ? (step % 4) : 0), k2 = 3;
    [[k1, R * (0.95 + pulse * 0.08), PALETTE.gold, spin], [k2, R * 0.7, PALETTE.violet, -spin * 1.4]].forEach(([k, rad, color, rot]) => {
      g.strokeStyle = color; g.globalAlpha = 0.35 + pulse * 0.3; g.lineWidth = 1;
      g.beginPath();
      for (let i = 0; i <= 360; i += 1) {
        const t = (i / 360) * Math.PI * 2;
        const r = rad * Math.cos(k * t);
        const x = cx + Math.cos(t + rot) * r, y = cy + Math.sin(t + rot) * r;
        if (i) g.lineTo(x, y); else g.moveTo(x, y);
      }
      g.stroke();
    });
    // Woven border: a ring of small triangles in three colors.
    const teeth = small ? 24 : 36;
    for (let i = 0; i < teeth; i += 1) {
      const a0 = (i / teeth) * Math.PI * 2 + spin, a1 = a0 + Math.PI / teeth, a2 = a0 + (2 * Math.PI) / teeth;
      const r0 = R * 1.16, r1 = R * (1.25 + pulse * 0.06);
      g.fillStyle = [PALETTE.magenta, PALETTE.orange, PALETTE.teal][i % 3];
      g.globalAlpha = 0.22 + pulse * 0.3;
      g.beginPath();
      g.moveTo(cx + Math.cos(a0) * r0, cy + Math.sin(a0) * r0);
      g.lineTo(cx + Math.cos(a1) * r1, cy + Math.sin(a1) * r1);
      g.lineTo(cx + Math.cos(a2) * r0, cy + Math.sin(a2) * r0);
      g.closePath(); g.fill();
    }
    g.globalAlpha = 1;

    // Spectrum rays around the core.
    const rays = small ? 48 : 72;
    const stride = Math.max(1, Math.floor((freq.length * 0.6) / rays));
    g.lineCap = "round"; g.lineWidth = Math.max(2, R / 60);
    for (let i = 0; i < rays; i += 1) {
      const v = freq[i * stride] / 255;
      if (v < 0.04) continue;
      const a = (i / rays) * Math.PI * 2 - Math.PI / 2 - spin * 0.5;
      const r0 = R * 0.42, r1 = R * (0.44 + v * 0.42);
      g.strokeStyle = v > 0.66 ? PALETTE.cream : v > 0.4 ? PALETTE.gold : PALETTE.orange;
      g.globalAlpha = 0.35 + v * 0.6;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      g.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      g.stroke();
    }
    g.globalAlpha = 1;

    // 16-step clock, like a playhead: the playing step glows gold.
    for (let i = 0; i < 16; i += 1) {
      const a = (i / 16) * Math.PI * 2 - Math.PI / 2;
      const x = cx + Math.cos(a) * R, y = cy + Math.sin(a) * R;
      const on = i === step;
      const s = (on ? 8 + stepGlow * 5 : 4.5) * (small ? 0.8 : 1);
      g.fillStyle = on ? PALETTE.gold : i % 4 === 0 ? PALETTE.cream : "rgba(255, 243, 214, 0.35)";
      g.beginPath(); g.moveTo(x, y - s); g.lineTo(x + s, y); g.lineTo(x, y + s); g.lineTo(x - s, y); g.closePath(); g.fill();
    }

    // Core: a sun that swells with the kick.
    const core = R * (0.3 + pulse * 0.1);
    const grad = g.createRadialGradient(cx, cy, core * 0.1, cx, cy, core);
    grad.addColorStop(0, PALETTE.cream); grad.addColorStop(0.45, PALETTE.gold); grad.addColorStop(1, "rgba(232, 63, 111, 0)");
    g.fillStyle = grad;
    g.beginPath(); g.arc(cx, cy, core, 0, Math.PI * 2); g.fill();

    // Glow layer: kick rings and particles.
    g.globalCompositeOperation = "lighter";
    for (let i = rings.length - 1; i >= 0; i -= 1) {
      const w = rings[i];
      w.r += R * 0.05; w.a *= 0.92;
      if (w.a < 0.03) { rings.splice(i, 1); continue; }
      g.strokeStyle = `rgba(245, 184, 61, ${w.a})`; g.lineWidth = 2;
      g.beginPath(); g.arc(cx, cy, w.r, 0, Math.PI * 2); g.stroke();
    }
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      const p = parts[i];
      p.x += p.vx; p.y += p.vy; p.vx *= 0.975; p.vy *= 0.975; p.life -= p.decay; p.rot += 0.1;
      if (p.life <= 0) { parts[i] = parts[parts.length - 1]; parts.pop(); continue; }
      g.globalAlpha = Math.min(1, p.life * 1.4);
      g.fillStyle = p.color;
      if (p.shard) {
        const s = p.size * 2;
        g.beginPath();
        for (let k = 0; k < 3; k += 1) {
          const a = p.rot + k * 2.094;
          if (k) g.lineTo(p.x + Math.cos(a) * s, p.y + Math.sin(a) * s); else g.moveTo(p.x + Math.cos(a) * s, p.y + Math.sin(a) * s);
        }
        g.closePath(); g.fill();
      } else {
        g.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
      }
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = "source-over";

    // Panels drawn solid on top so text stays sharp over the trails.
    g.fillStyle = PALETTE.night;
    g.fillRect(0, 0, width, top - 6);
    g.fillRect(0, height - bottom + 4, width, bottom);
    if (right) g.fillRect(width - right, top - 6, right, height - top - bottom + 10);
    readouts(false);
    waveformBars(height - bottom + 12, bottom - 20);
    if (right) meterColumn(width - right + 12, top + 18, height - top - bottom - 40, lv);
  }

  function waveformBars(y, h) {
    // A scrolling row of the last two seconds of loudness, with a playhead line at the newest bar.
    const pad = small ? 14 : 22;
    const n = small ? 60 : HISTORY;
    const w = (width - pad * 2) / n;
    g.font = `600 10px ${mono}`;
    for (let i = 0; i < n; i += 1) {
      const v = history[(head - n + i + HISTORY * 2) % HISTORY];
      const bh = Math.max(1, v * h);
      g.fillStyle = i > n - 4 ? PALETTE.cream : PALETTE.teal;
      g.globalAlpha = 0.35 + (i / n) * 0.65;
      g.fillRect(pad + i * w, y + h - bh, Math.max(1, w - 1.5), bh);
    }
    g.globalAlpha = 1;
    g.fillStyle = PALETTE.gold;
    g.fillRect(width - pad - 1, y - 4, 2, h + 6);
  }

  // Calm mode: readouts and three still level columns. No particles, no spinning, no bursts, no trails.
  function calmFrame(now, audioTime) {
    if (!width) return;
    while (queue.length && queue[0].time <= audioTime + 0.01) {
      const d = queue.shift();
      parts.length = 0; rings.length = 0;
      const top = headline(d.types || []);
      if (top) { label = VOICES[top].label; labelColor = VOICES[top].color; }
      if (typeof d.bpm === "number") bpm = d.bpm;
      if (typeof d.swing === "number") swing = d.swing;
      if (d.step >= 0) step = d.step;
    }
    const lv = levels();
    g.fillStyle = PALETTE.night;
    g.fillRect(0, 0, width, height);
    readouts(true);
    const cols = [[lv.low, PALETTE.gold], [lv.mid, PALETTE.magenta], [lv.high, PALETTE.teal]];
    const barW = Math.min(80, width / 7);
    const base = height - 24, room = height - (small ? 110 : 140);
    cols.forEach(([level, color], i) => {
      const x = width / 2 + (i - 1) * barW * 1.6 - barW / 2;
      g.globalAlpha = 0.85; g.fillStyle = color;
      const h = Math.max(4, level * room);
      g.fillRect(x, base - h, barW, h);
    });
    g.globalAlpha = 1;
  }

  return { resize, hit, frame, calmFrame, get particleCount() { return parts.length; } };
}
