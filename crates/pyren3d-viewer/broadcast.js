import { courses } from "./race-catalog.js";

// Match the official course distance to the projected polyline. Smooth the
// heading across bends without cutting corners in the official progress.
export function locate(points, dist, m, length = courses.aneto.m) {
  const at = (x) => {
    const d = Math.min(1, Math.max(0, x / length)) * dist.at(-1);
    let i = 1,
      j = dist.length - 1;
    while (i < j) {
      const mid = (i + j) >> 1;
      if (dist[mid] < d) i = mid + 1;
      else j = mid;
    }
    const f = (d - dist[i - 1]) / (dist[i] - dist[i - 1] || 1);
    return points[i].map((n, k) => points[i - 1][k] + (n - points[i - 1][k]) * f);
  };
  const [x, z, alt] = at(m),
    a = at(m - 6),
    b = at(m + 8);
  return { x, z, alt, heading: (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI };
}
// Limit prediction on a dropped connection. Only the server can cross the line.
export function liveAt(row, age, length = courses.aneto.m) {
  if (row.status !== "running") return { m: row.m, speed: 0 };
  const v = row.speed || 0;
  const seconds = Math.max(0, Math.min(10, age / 1000));
  return { m: Math.min(length - 0.01, row.m + (v / 3.6) * seconds), speed: seconds < 10 ? v : 0 };
}
export function replayAt(row, t) {
  if (!row.trace?.length || t >= row.time) return { m: row.m, speed: 0 };
  const i = Math.min(Math.floor(t / 15), row.trace.length - 1);
  const next = row.trace[i + 1] ?? row.m;
  const seconds = Math.max(1, Math.min(15, row.time - i * 15));
  const v = (next - row.trace[i]) / seconds;
  return { m: row.trace[i] + v * (t - 15 * i), speed: v * 3.6 };
}

function footsteps() {
  let context, timer;
  return {
    enabled: false,
    async toggle() {
      if (this.enabled) {
        this.enabled = false;
        await context.suspend();
        return;
      }
      context ??= new AudioContext();
      await context.resume();
      this.enabled = true;
    },
    play(speed, reserve) {
      if (!this.enabled || speed <= 0 || context.currentTime < timer) return;
      // A short filtered gravel impact and a much softer breath every four steps.
      const t = context.currentTime;
      timer = t + Math.max(0.26, 0.55 - speed * 0.022);
      const breath = Math.floor(t * 2) % 4 === 0;
      const len = breath ? 0.36 : 0.095;
      const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * len), context.sampleRate);
      const wave = buffer.getChannelData(0);
      for (let i = 0; i < wave.length; i++)
        wave[i] =
          (Math.random() * 2 - 1) *
          (0.18 * Math.exp(-i / (context.sampleRate * 0.022)) +
            (breath ? 0.014 * (2 - reserve / 100) * Math.sin((Math.PI * i) / wave.length) : 0));
      const source = context.createBufferSource(),
        filter = context.createBiquadFilter();
      source.buffer = buffer;
      filter.frequency.value = 1050;
      source.connect(filter).connect(context.destination);
      source.start();
    },
    destroy() {
      context?.close();
    },
  };
}

export function broadcast({ root, route, d, board, mobile, loadViewer, notify, clock }) {
  const course = courses[route.id];
  const canvas = document.getElementById("viewport"),
    q = (s) => root.querySelector(s);
  const small = matchMedia("(max-width:970px)");
  const audio = footsteps();
  let race,
    arrivedAt = 0,
    follow,
    camera =
      mobile || small.matches || matchMedia("(prefers-reduced-motion: reduce)").matches ? "map" : "auto";
  let raf,
    loading = false,
    failed = false,
    stopped = false,
    lastBoard = -Infinity,
    last = 0;
  let replay = null,
    playing = false,
    duration = 0,
    autoUntil = 0,
    priorRank,
    smoothed,
    positions = new Map();
  function stop3d() {
    canvas.removeAttribute("data-aneto");
    canvas.removeAttribute("data-route");
    canvas.removeAttribute("data-filming");
    document.body.classList.remove("race-tv");
  }
  function showCamera() {
    root
      .querySelectorAll("[data-camera]")
      .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.camera === camera)));
    if (mobile || small.matches || camera === "map" || failed) {
      stop3d();
      return;
    }
    if (!canvas.hasAttribute("data-route"))
      canvas.dataset.route = JSON.stringify(route.points.map(([x, z]) => [x, z]));
    if (!loading) {
      loading = true;
      loadViewer().catch(() => {
        if (!stopped) {
          failed = true;
          camera = "map";
          showCamera();
          notify("3D indisponible. La carte reste active.");
        }
      });
    }
  }
  function update(r) {
    const now = performance.now();
    race = r;
    arrivedAt = now - Math.max(0, (r.serverNow ?? r.now) - r.now);
    const mine = r.rows.find((x) => x.me);
    follow ??= mine?.bib ?? r.rows[0].bib;
    const row = r.rows.find((p) => p.bib === follow);
    if (priorRank !== row.rank || Math.abs(row.m - course.aid) < 12 || Math.abs(row.m - course.summit) < 12)
      autoUntil = now + 6500;
    priorRank = row.rank;
    duration = Math.max(...r.rows.map((p) => p.time));
    if (!raf) {
      showCamera();
      raf = requestAnimationFrame(frame);
    }
  }
  function frame(now) {
    if (stopped) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.25, (now - last) / 1000);
    last = now;
    if (playing) {
      replay = Math.min(duration, replay + dt * Number(q("[data-multiplier]").value));
      if (replay >= duration) {
        playing = false;
        q("[data-replay]").textContent = "Revoir";
      }
    }
    const film = !mobile && !small.matches && camera !== "map" && !failed;
    if (!film && !playing && !audio.enabled && now - lastBoard < 360) return;
    const t =
      replay ??
      (race.phase === "live"
        ? Math.max(0, (race.now - race.start + Math.min(10000, now - arrivedAt)) / 1000)
        : duration);
    const rows = race.rows.map((p) => {
      if (replay != null) return { ...p, ...replayAt(p, t) };
      const { m: goal, speed } = liveAt(p, now - arrivedAt, course.m);
      const old = positions.get(p.bib);
      const m =
        old == null || Math.abs(old - goal) > 10 ? goal : old + (goal - old) * (1 - Math.exp(-dt * 5));
      positions.set(p.bib, m);
      return { ...p, m: Math.min(course.m, m), speed };
    });
    const focus = rows.find((p) => p.bib === follow);
    const ceremony =
      film &&
      race.phase === "finished" &&
      replay === null &&
      camera === "auto" &&
      rows[0].status === "finished";
    audio.play(focus.speed, race.me?.state?.reserve ?? 100);
    if (now - lastBoard > (playing ? 65 : 360)) {
      lastBoard = now;
      const pins = rows.map((p) => ({
        ...p,
        m: (p.m / course.m) * d.at(-1),
        color: p.me ? "#e94e13" : p.bib === follow ? "#197c76" : "#172a43",
      }));
      board.events(
        pins.sort((a, b) => Number(a.me) - Number(b.me)),
        -1,
      );
      if (replay != null) {
        q("[data-weather]").hidden = true;
        q("[data-scrub]").value = t;
        q("[data-replay-time]").textContent = clock(Math.floor(t));
      }
      q("[data-following]").textContent = ceremony
        ? "Podium · La Renclusa"
        : focus.name + " · " + (focus.m / 1000).toFixed(2).replace(".", ",") + " km";
    }
    if (!film) return;
    const drone =
      !ceremony && (camera === "drone" || (camera === "auto" && (now < autoUntil || t % 90 > 75)));
    const group = ceremony
      ? rows.filter((p) => p.rank && p.rank <= 3)
      : [focus, ...rows.filter((p) => p !== focus && Math.abs(p.m - focus.m) < 500)];
    const riders = group.map((p, i) => {
      const pos = locate(route.points, d, p.m, course.m);
      // A runner has a lane only when riders overlap in a group.
      const offset = rows.filter((o) => o.bib < p.bib && Math.abs(o.m - p.m) < 2).length;
      const side = ceremony
        ? Math.ceil(i / 2) * (i % 2 ? 1 : -1) * 1.25
        : Math.ceil(offset / 2) * (offset % 2 ? 1 : -1) * 0.7;
      const heading = (pos.heading * Math.PI) / 180;
      if (!i && !ceremony) {
        smoothed ??= pos.heading;
        const turn = ((pos.heading - smoothed + 540) % 360) - 180;
        smoothed = (smoothed + turn * (1 - Math.exp(-dt * 3)) + 360) % 360;
        pos.heading = smoothed;
      }
      return {
        x: pos.x + side * Math.cos(heading),
        z: pos.z - side * Math.sin(heading),
        heading: pos.heading,
        bib: p.bib,
        speed: p.speed / 3.6,
        jacket: !!p.gear?.jacket,
        poles: !!p.gear?.poles,
        flasks: p.me ? race.me.plan.flasks : 2,
      };
    });
    canvas.dataset.aneto = JSON.stringify({
      riders,
      ceremony,
      drone,
      at: race.start + t * 1000,
      elapsed: t,
      evolving: race.evolving,
      weather: race.weather,
    });
    document.body.classList.toggle("race-tv", canvas.hasAttribute("data-filming"));
  }
  function action(b) {
    if (b.dataset.camera) {
      camera = b.dataset.camera;
      showCamera();
    }
    if (b.dataset.follow) {
      if (race.phase === "finished" && camera === "auto") {
        camera = "chase";
        showCamera();
      }
      follow = Number(b.dataset.follow);
      smoothed = undefined;
      autoUntil = performance.now() + 3600;
    }
    if (b.hasAttribute("data-sound"))
      audio
        .toggle()
        .then(() => {
          b.textContent = audio.enabled ? "Couper le son" : "Son";
          b.setAttribute("aria-pressed", String(audio.enabled));
        })
        .catch(() => notify("Son indisponible."));
    if (b.hasAttribute("data-replay")) {
      if (replay === null || replay >= duration) replay = 0;
      playing = !playing;
      b.textContent = playing ? "Pause" : "Reprendre";
    }
  }
  small.addEventListener("change", showCamera);
  return {
    update,
    action,
    seek(n) {
      replay = Math.min(n, duration);
      playing = false;
      q("[data-replay]").textContent = "Reprendre";
    },
    destroy() {
      stopped = true;
      small.removeEventListener("change", showCamera);
      cancelAnimationFrame(raf);
      stop3d();
      audio.destroy();
    },
  };
}
