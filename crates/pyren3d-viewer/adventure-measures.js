// Opt-in only. One reading per five seconds, no timer or frame callback during normal play.
const sampleMs = 5000;
const limit = 30 * 60 * 1000;
const round = value => Math.round(value * 100) / 100;

export function batteryLoss(from, to) {
  return Number.isFinite(from) && Number.isFinite(to) && from <= 100 && to >= 0 && to <= from
    ? round(from - to) : null;
}

export function report(samples, reason, charged) {
  const first = samples[0], last = samples.at(-1);
  const elapsedMs = last.ms - first.ms;
  const frames = last.frames - first.frames;
  const batteryPoints = charged || reason === "hidden" ? null : batteryLoss(first.batteryPct, last.batteryPct);
  const peak = key => {
    const values = samples.map(s => s[key]).filter(Number.isFinite);
    return values.length ? Math.max(...values) : null;
  };
  return {
    reason, elapsedMs, frames,
    fps: elapsedMs > 0 ? round(frames * 1000 / elapsedMs) : null,
    peakWasmBytes: peak("wasmBytes"), peakJsHeapBytes: peak("jsHeapBytes"),
    charged, batteryPoints,
    samples,
  };
}

export function installMeasures(counter, memory) {
  const canvas = document.getElementById("viewport");
  const button = document.createElement("button");
  button.id = "av-measure";
  button.type = "button";
  button.textContent = "Mesurer";
  button.style.cssText = "position:fixed;top:calc(env(safe-area-inset-top) + 52px);left:50%;transform:translateX(-50%);z-index:10000;background:#122335;color:white;border:1px solid #87ddbf;border-radius:12px;padding:10px;font:600 14px system-ui";
  const dialog = document.createElement("dialog");
  dialog.style.cssText = "width:min(310px,80vw);padding:20px;border:0;border-radius:16px;background:#122335;color:white;font:16px/1.5 system-ui";
  dialog.innerHTML = `<strong>Mesures Aventure</strong>
    <p></p>
    <fieldset style="border:0;padding:0 0 16px">
      <legend>Batterie hors charge, si connue</legend>
      <label>Début <input type="number" min="0" max="100" inputmode="numeric"> %</label>
      <label>Fin <input type="number" min="0" max="100" inputmode="numeric"> %</label>
    </fieldset>
    <a href="#" style="color:#87ddbf" download="aventure-mesures.json">Télécharger le relevé JSON</a>
    <form method="dialog" style="margin-top:16px"><button>Fermer</button></form>`;
  document.body.append(button, dialog);
  const download = dialog.querySelector("a");
  const manual = dialog.querySelector("fieldset");
  const [from, to] = manual.querySelectorAll("input");
  let samples, timer, start, battery, charged, result;
  const active = () => document.body.hasAttribute("data-adventure");
  const checkCharge = () => { if (battery?.charging) charged = true; };

  function read(end) {
    const ms = Math.round(performance.now() - start);
    const frames = counter(!end);
    const previous = samples.at(-1);
    checkCharge();
    samples.push({
      ms, frames,
      fps: previous && ms > previous.ms ? round((frames - previous.frames) * 1000 / (ms - previous.ms)) : null,
      width: canvas.width, height: canvas.height,
      wasmBytes: memory.buffer.byteLength,
      jsHeapBytes: performance.memory?.usedJSHeapSize ?? null,
      batteryPct: battery ? round(battery.level * 100) : null,
    });
  }

  function stop(reason) {
    clearInterval(timer);
    timer = null;
    read(true);
    battery?.removeEventListener("chargingchange", checkCharge);
    result = {
      version: document.querySelector('meta[name="app-version"]')?.content ?? null,
      backend: canvas.dataset.backend,
      ...report(samples, reason, charged),
    };
    button.textContent = "Résultats";
    button.hidden = false;
  }

  function show() {
    const { fps, elapsedMs, batteryPoints, peakWasmBytes, reason } = result;
    manual.hidden = !!battery || reason === "hidden";
    from.value = to.value = "";
    to.setCustomValidity("");
    dialog.querySelector("p").textContent = [
      reason === "hidden" || reason === "exit" ? "Mesure interrompue." : "",
      Math.round(elapsedMs / 1000) + " s · " + (fps == null ? "FPS indisponibles" : fps + " FPS"),
      "· Mémoire Wasm jusqu’à " + round(peakWasmBytes / 1048576) + " Mio.",
      batteryPoints == null ? "Baisse de batterie non mesurable." : "Batterie en baisse de " + batteryPoints + " points.",
    ].join(" ");
    dialog.showModal();
  }

  download.onclick = event => {
    const data = { ...result };
    if (!manual.hidden && (from.value || to.value)) {
      const loss = batteryLoss(from.valueAsNumber, to.valueAsNumber);
      to.setCustomValidity(loss == null ? "Vérifie les deux niveaux de batterie hors charge." : "");
      if (!from.reportValidity() || !to.reportValidity()) return event.preventDefault();
      data.manualBattery = { startPct: from.valueAsNumber, endPct: to.valueAsNumber, points: loss };
    }
    if (download.protocol === "blob:") URL.revokeObjectURL(download.href);
    download.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
  };
  dialog.onclose = () => {
    if (download.protocol === "blob:") URL.revokeObjectURL(download.href);
    download.href = "#";
    result = null;
    button.textContent = "Mesurer";
    button.hidden = !active();
  };
  button.onclick = async () => {
    if (timer) stop("manual");
    if (result) return show();
    button.disabled = true;
    try {
      battery = await navigator.getBattery?.();
    } catch {
      battery = null;
    }
    button.disabled = false;
    if (!active() || document.hidden) return;
    samples = [];
    charged = battery ? false : null;
    battery?.addEventListener("chargingchange", checkCharge);
    start = performance.now();
    read(false);
    button.textContent = "Arrêter";
    timer = setInterval(() => {
      if (performance.now() - start >= limit) return stop("limit");
      read(false);
      button.textContent = "Arrêter · " + samples.at(-1).fps + " FPS";
    }, sampleMs);
  };
  function sync() {
    if (timer && !active()) stop("exit");
    button.hidden = !active() && !result;
  }
  sync();
  new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ["data-adventure"] });
  document.addEventListener("visibilitychange", () => {
    if (timer && document.hidden) stop("hidden");
  });
}
