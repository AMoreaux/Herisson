// Local diagnostics for ?mesures=rendu. Timing and visual stability are
// separate runs: reading back the GPU would bias the frame intervals.
const round = value => Math.round(value * 100) / 100;

export function frameStats(intervals) {
  if (!intervals.length) return null;
  const ordered = [...intervals].sort((a, b) => a - b);
  const elapsed = intervals.reduce((t, n) => t + n, 0);
  return {
    frames: intervals.length,
    elapsedMs: round(elapsed),
    fps: round(intervals.length * 1000 / elapsed),
    p95Ms: round(ordered[Math.ceil(0.95 * ordered.length) - 1]),
    above50Ms: intervals.filter(dt => dt > 50).length,
  };
}

// A pixel which brightens then darkens (or vice versa) by at least
// 12 levels is a candidate for shimmer. A monotone fade is not a reversal.
export function reversalPct(a, b, c) {
  let peaks = 0;
  for (let i = 0; i < a.length; i++) {
    const left = b[i] - a[i], right = b[i] - c[i];
    if (left * right > 0 && Math.min(Math.abs(left), Math.abs(right)) >= 12) peaks++;
  }
  return round(100 * peaks / a.length);
}

function sample(canvas, ms) {
  const relief = JSON.parse(window.pyren3dReliefInfo?.() || "{}");
  const vegetation = JSON.parse(window.pyren3dVegetationInfo?.() || "{}");
  return {
    ms: Math.round(ms), width: canvas.width, height: canvas.height,
    gpuClass: relief.gpuClass, level: relief.level, lidarTriangles: relief.lidarTriangles,
    nearTriangles: relief.nearTriangles, distanceM: vegetation.cinemaDistanceM,
    trees: vegetation.instances?.trees, pending: vegetation.tiles?.pending,
  };
}

function luminance(ctx, canvas) {
  const { width, height } = ctx.canvas;
  ctx.drawImage(canvas, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  const pixels = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    pixels[j] = (54 * data[i] + 183 * data[i + 1] + 19 * data[i + 2]) >> 8;
  }
  return pixels;
}

export function measureFrames(frame) {
  const canvas = document.getElementById("viewport");
  const box = document.createElement("details");
  box.id = "render-measures";
  box.style.cssText = "position:fixed;left:12px;bottom:72px;max-width:min(310px,86vw);z-index:10000;background:#102235ee;border:1px solid #87ddbf;border-radius:12px;color:white;padding:10px;font:14px/1.45 system-ui";
  box.innerHTML = `<summary style="cursor:pointer">Mesurer le rendu</summary>
    <p>Déplace-toi pour mesurer la fluidité. Pour la stabilité, garde la caméra fixe, sans vent si possible.</p>
    <button type="button">Fluidité · 20 s</button>
    <button type="button">Stabilité · 24 images</button>
    <p role="status"></p><a hidden style="color:#87ddbf" download="herisson-rendu.json">Télécharger le relevé JSON</a>`;
  document.body.append(box);
  const [speed, stability] = box.querySelectorAll("button");
  const status = box.querySelector("[role=status]");
  const link = box.querySelector("a");
  let run;
  function end(message, data) {
    status.textContent = message;
    if (data) {
      link.href = URL.createObjectURL(new Blob([JSON.stringify({
        version: document.querySelector('meta[name="app-version"]')?.content,
        backend: canvas.dataset.backend, samples: run.samples, ...data,
      })], { type: "application/json" }));
      link.hidden = false;
    }
    run = null;
    speed.disabled = stability.disabled = false;
  }
  function begin(fixed) {
    if (link.href) URL.revokeObjectURL(link.href);
    link.hidden = true;
    if (canvas.dataset.backend !== "webgpu") return end("Attends l’ouverture de la vue 3D.");
    let ctx;
    if (fixed) {
      const probe = document.createElement("canvas");
      probe.width = 256;
      probe.height = Math.round(probe.width * canvas.height / canvas.width);
      ctx = probe.getContext("2d", { willReadFrequently: true });
      if (!ctx) return end("Lecture de l’image indisponible.");
    }
    run = { ctx, samples: [], intervals: [], peaks: [], count: 0 };
    speed.disabled = stability.disabled = true;
    status.textContent = fixed ? "Garde la caméra fixe…" : "Mesure en cours…";
  }
  speed.onclick = () => begin(false);
  stability.onclick = () => begin(true);
  document.addEventListener("visibilitychange", () => {
    if (run && document.hidden) end("Mesure interrompue, onglet masqué.");
  });
  return now => {
    const presented = frame(now);
    if (!run) return;
    if (canvas.dataset.backend !== "webgpu") return end("La vue 3D a été interrompue.");
    if (!presented) return;
    try {
      run.start ??= now;
      const elapsed = now - run.start;
      if (!run.samples.length || elapsed - run.samples.at(-1).ms >= 500) {
        run.samples.push(sample(canvas, elapsed));
      }
      if (run.ctx) {
        const first = run.samples[0];
        if (canvas.width !== first.width || canvas.height !== first.height) {
          return end("Résolution modifiée. Relance la mesure à taille stable.");
        }
        const pixels = luminance(run.ctx, canvas);
        if (run.a) run.peaks.push(reversalPct(run.a, run.b, pixels));
        run.a = run.b;
        run.b = pixels;
        if (++run.count === 24) {
          const mean = round(run.peaks.reduce((sum, n) => sum + n, 0) / run.peaks.length);
          end(`Variations alternées sur ${mean} % des pixels en moyenne. Le vent et les animations peuvent aussi en produire.`,
            { frames: run.count, reversalPct: run.peaks, meanPct: mean });
        }
      } else {
        if (now > run.last) run.intervals.push(now - run.last);
        run.last = now;
        if (elapsed < 20000) return;
        const stats = frameStats(run.intervals);
        end(`${stats.fps} FPS · 95 % des intervalles ≤ ${stats.p95Ms} ms · ${stats.above50Ms} au-delà de 50 ms.`, stats);
      }
    } catch {
      end("Mesure indisponible dans ce navigateur.");
    }
  };
}
