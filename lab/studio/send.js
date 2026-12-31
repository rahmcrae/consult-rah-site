// Send: posts a recorded clip to Rah's Google Apps Script inbox, which saves it to a Drive folder.
// The form stays hidden until the studio section's data-send-url holds the web app address
// (setup: tools/beat-inbox/SETUP.md). Sent as text/plain JSON so the browser skips the CORS
// preflight that Apps Script can't answer.

export const MAX_BYTES = 8 * 1024 * 1024;
const COOLDOWN_MS = 60 * 1000;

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

export function wireSend(root) {
  const form = root.querySelector("#sendForm");
  const button = root.querySelector("#sendButton");
  const status = root.querySelector("#sendStatus");
  const url = (root.dataset.sendUrl || "").trim();
  let clip = null;
  if (!form) return;

  window.addEventListener("beatlab:record", (e) => {
    if (!e.detail || e.detail.state !== "done") { form.hidden = true; return; }
    clip = e.detail.clip;
    form.hidden = !url;
    status.textContent = "";
    button.disabled = false;
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!clip || !url) return;
    const data = new FormData(form);
    if (!data.get("consent")) { status.textContent = "Please tick the box first."; return; }
    if (clip.blob.size > MAX_BYTES) { status.textContent = "This clip is too large to send. Try a shorter one."; return; }
    const last = Number(store.get("beatlab:lastSend") || 0);
    if (Date.now() - last < COOLDOWN_MS) { status.textContent = "Thanks! Please wait a minute before sending another."; return; }
    let clientId = store.get("beatlab:client");
    if (!clientId) { clientId = Math.random().toString(36).slice(2, 12); store.set("beatlab:client", clientId); }
    button.disabled = true;
    status.textContent = "Sending…";
    try {
      const body = JSON.stringify({
        clip: await blobToBase64(clip.blob), type: clip.type, name: clip.name,
        consent: true, website: String(data.get("website") || ""), client: clientId,
      });
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || !out.ok) throw new Error(out.error || `HTTP ${res.status}`);
      store.set("beatlab:lastSend", String(Date.now()));
      status.textContent = "Sent. Thank you! Rah reviews every clip before anything is shown.";
      window.dispatchEvent(new CustomEvent("beatlab:send", { detail: { ok: true } }));
    } catch (err) {
      button.disabled = false;
      status.textContent = "That didn't go through. You can try again, or download the clip instead.";
      console.error("Send failed:", err);
    }
  });
}
