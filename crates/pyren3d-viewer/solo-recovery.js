import { accountId } from "./access.js";

const week = 7 * 86400000;
export function usableSave(record, now = Date.now()) {
  const c = record?.checkpoint;
  return !!(record?.writer && Number.isFinite(record.savedAt) && now - record.savedAt < week
    && c?.version === 1 && typeof c.runId === "string" && c.runId
    && typeof c.name === "string" && typeof c.paused === "boolean"
    && [c.seconds, c.distance, c.total].every(n => Number.isFinite(n) && n >= 0)
    && typeof c.data === "string" && c.data.length && c.data.length <= 32 * 1024 * 1024);
}

export function saveSummary({ savedAt, checkpoint: c }) {
  const km = n => (n / 1000).toFixed(1).replace(".", ",");
  const date = new Date(savedAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
  const progress = c.distance < 1000 ? Math.round(c.distance) + " m" : km(c.distance) + " km";
  return `${c.name} · ${progress} sur ${km(c.total)} km · ${date}`;
}

// IndexedDB keeps the potentially large replay out of synchronous localStorage.
// Compare the writer inside the transaction so a stale tab cannot replace or
// delete a different outing. A failed write keeps the previous checkpoint.
function storage(id, expected, next) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("herisson-solo", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("outings");
    open.onerror = () => reject(open.error);
    open.onblocked = () => {
      open.onsuccess = () => open.result.close();
      reject(new Error("Stockage occupé"));
    };
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("outings", "readwrite");
      db.close();
      const store = tx.objectStore("outings");
      const read = store.get(id);
      let result;
      read.onsuccess = () => {
        const previous = read.result;
        if (expected === "forget") {
          store.delete(id);
        } else if (expected === undefined) {
          if (previous && !usableSave(previous)) store.delete(id);
          else result = previous;
        } else if ((previous?.writer ?? null) === expected) {
          if (next) store.put(next, id);
          else store.delete(id);
          result = true;
        }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
    };
  });
}

const unavailable = "Reprise indisponible sur cet appareil";
export function createRecorder({ owner, clock, capture, write, notify }) {
  let session;
  // Serialize writes, including a final delete if the player finishes while
  // a save is in flight. Never acquire the slot again after a newer writer.
  let pending = Promise.resolve();
  function persist(s, checkpoint) {
    const record = checkpoint && { writer: s.writer, savedAt: clock(), checkpoint };
    pending = pending.then(async () => {
      if (s.id !== owner() || s.stale) return;
      const ok = await write(s.id, s.expected, record);
      if (ok) s.expected = s.writer;
      else s.stale = true;
      if (session === s) notify(ok ? "Reprise enregistrée sur cet appareil" : "Reprise gérée dans un autre onglet");
    }).catch(() => { if (session === s) notify(unavailable); });
    return pending;
  }
  function flush() {
    const s = session;
    if (!s?.runId || s.stale || s.id !== owner()) return;
    s.last = clock();
    if (s.paused) notify("Enregistrement…");
    try {
      const checkpoint = capture().checkpoint;
      if (checkpoint?.runId === s.runId) return persist(s, checkpoint);
    } catch { /* The game remains playable if the snapshot cannot be created. */ }
    notify(unavailable);
  }
  return {
    begin(previous, runId) {
      const id = owner();
      session = id && { id, runId, expected: previous?.writer ?? null,
        writer: crypto.getRandomValues(new Uint32Array(4)).join("-") };
    },
    forget() {
      if (session) session.stale = true;
      session = undefined;
    },
    tick(state) {
      const s = session;
      if (!s || !state?.runId || state.demo || state.adventure || state.discovery || state.ready) return;
      s.runId ??= state.runId;
      if (s.runId !== state.runId) return;
      const interval = state.length >= 30000 ? 30000 : 15000;
      if (s.paused === state.paused && (state.paused || clock() - s.last < interval)) return;
      s.paused = state.paused;
      return flush();
    },
    flush,
    end(runId) {
      const s = session;
      if (!s || s.runId !== runId) return;
      session = undefined;
      return persist(s, null);
    },
  };
}

export const soloRecorder = createRecorder({
  owner: accountId, clock: Date.now, write: storage,
  capture: () => JSON.parse(window.pyren3dCourse('{"action":"solo-save"}')),
  notify(message) {
    const notice = document.querySelector("#solo-live .solo-save");
    if (notice) {
      notice.textContent = message;
      notice.toggleAttribute("data-error", message === unavailable || message.includes("autre onglet"));
    }
  },
});

export async function savedSolo() {
  const id = accountId();
  if (!id) return;
  const record = await storage(id);
  if (id === accountId()) return record;
}

// Like the provisional report, checkpoints include simulated heart rates.
export async function forgetSolo(id) {
  soloRecorder.forget();
  if (id) await storage(id, "forget");
}

export async function showSoloResume(root, signal) {
  const id = accountId();
  const previous = await savedSolo().catch(() => null);
  if (!previous || signal.aborted) return;
  const banner = document.createElement("section");
  banner.className = "solo-resume";
  banner.setAttribute("aria-label", "Sortie solo interrompue");
  banner.innerHTML = `<div><strong>Sortie solo interrompue</strong>
    <span></span></div><a class="hm-primary" href="#course/reprise">Reprendre ma sortie</a>
    <button type="button">Effacer</button>`;
  banner.querySelector("span").textContent = saveSummary(previous);
  banner.querySelector("button").onclick = async () => {
    if (accountId() !== id || !confirm("Effacer la reprise de cette sortie sur cet appareil ?")) return;
    try {
      const removed = await storage(id, previous.writer, null);
      banner.remove();
      if (!removed && !signal.aborted) return showSoloResume(root, signal);
      if (!signal.aborted) root.querySelector("h1")?.focus({ preventScroll: true });
    } catch {
      banner.querySelector("strong").textContent = "Impossible d’effacer cette reprise";
    }
  };
  root.querySelector("main").before(banner);
}
