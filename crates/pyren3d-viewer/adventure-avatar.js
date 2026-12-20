// A compact, on-demand 3D turntable. The preview has no dependency on
// account data, the Course wardrobe or the live simulation.
import { esc } from "./course.js";
const skin = ["#ffe0bc", "#e8b183", "#c9885a", "#a46240", "#74432f", "#44291e"];
const hair = ["#291d1a", "#5d3925", "#a5572d", "#cda86d", "#ddc39e", "#a2a3a6"];
const shorts = ["#1b2b40", "#e05c32", "#168278", "#7146a1", "#9f3356", "#3564ac"];
const steel = "#a9c5d5",
  ink = "#192532",
  snow = "#f0f3ea",
  sun = "#ff9346";
const tau = 2 * Math.PI;
function paint(color, f) {
  const n = parseInt(color.slice(1), 16);
  return (
    "rgb(" + [16, 8, 0].map((shift) => Math.min(255, Math.round(((n >> shift) & 255) * f))).join(",") + ")"
  );
}

export function previewMesh(avatar, items = []) {
  const triangles = [];
  function shape(x, y, z, rings, color, sides = 12) {
    const points = rings.map(([h, w, d, dx = 0, dz = 0]) =>
      Array.from({ length: sides }, (_, i) => [
        x + dx + w * Math.cos((tau * i) / sides),
        y + h,
        z + dz + d * Math.sin((tau * i) / sides),
      ]),
    );
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      for (let j = 0; j < sides; j++) {
        const k = (j + 1) % sides;
        const fill = Array.isArray(color) ? color[i - 1] : color;
        triangles.push([a[j], b[j], b[k], fill], [a[j], b[k], a[k], fill]);
      }
    }
  }
  function body(x, y, z, w, h, d, c, dx = 0, dz = 0) {
    shape(
      x,
      y,
      z,
      [
        [0, 0, 0],
        [0.09 * h, 0.79 * w, 0.79 * d],
        [0.32 * h, w, d, dx * 0.32, dz * 0.32],
        [0.79 * h, w * 0.91, d * 0.91, dx * 0.8, dz * 0.8],
        [0.97 * h, w * 0.7, d * 0.72, dx, dz],
        [h, 0, 0, dx, dz],
      ],
      c,
    );
  }
  const both = [-1, 1];
  if (avatar) {
    const a = avatar,
      f = a.female,
      skinTone = skin[a.skin],
      hairTone = hair[a.hair],
      fabric = shorts[a.shorts];
    for (const side of both) {
      body(side * 0.102, 0, 0.041, 0.053, 0.085, 0.118, skinTone);
      body(side * 0.102, 0.036, 0, 0.064, 0.47, 0.074, skinTone, side * 0.008);
      body(side * 0.11, 0.458, 0, 0.093, 0.425, 0.092, skinTone, -side * 0.018);
      body(side * 0.098, 0.744, 0, 0.101, 0.19, 0.102, fabric);
      body(side * 0.194, 1.116, 0, 0.06, 0.33, 0.06, skinTone, -0.011 * side);
      body(side * 0.237, 0.871, 0.035, 0.045, 0.3, 0.05, skinTone, -0.046 * side, -0.04);
      body(side * 0.24, 0.8, 0.045, 0.042, 0.14, 0.044, skinTone);
    }
    shape(
      0,
      0.82,
      0,
      [
        [0, 0, 0],
        [0.04, 0.15, 0.084],
        [0.14, 0.171, 0.108],
        [0.254, f ? 0.123 : 0.144, 0.094],
        [0.44, 0.17, 0.118],
        [0.555, f ? 0.195 : 0.218, 0.109],
        [0.62, 0.135, 0.075],
        [0.66, 0.05, 0.058],
      ],
      skinTone,
    );
    shape(
      0,
      0.817,
      0,
      [
        [0, 0, 0],
        [0.021, 0.192, 0.116],
        [0.1, 0.195, 0.13],
        [0.121, 0.191, 0.125],
        [0.144, 0.189, 0.124],
        [0.145, 0, 0],
      ],
      [fabric, fabric, fabric, steel, steel],
    );
    if (f) {
      body(0, 1.205, 0, 0.182, 0.161, 0.129, fabric);
      for (const side of both) body(0.109 * side, 1.331, 0.037, 0.026, 0.109, 0.065, fabric);
    }
    body(0, 1.413, 0, 0.071, 0.124, 0.07, skinTone);
    body(0, 1.491, 0, 0.103, 0.261, 0.115, skinTone);
    for (const side of both) {
      body(0.101 * side, 1.566, 0.004, 0.015, 0.065, 0.022, skinTone);
      body(0.044 * side, 1.607, 0.104, 0.01, 0.015, 0.009, ink);
    }
    body(0, 1.565, 0.107, 0.016, 0.044, 0.022, skinTone);
    if (a.beard) body(0, 1.479, 0.026, 0.097, 0.097, 0.092, hairTone);
    if (a.style) body(0, 1.665, -0.008, 0.111, 0.095, 0.123, hairTone);
    if (a.style === 2) body(0, 1.371, -0.132, 0.058, 0.326, 0.047, hairTone, 0, 0.035);
    if (a.style === 3)
      for (const side of both) body(0.092 * side, 1.452, -0.044, 0.045, 0.275, 0.093, hairTone);
    if (a.cap) {
      body(0, 1.682, 0, 0.124, 0.087, 0.134, sun);
      body(0, 1.676, 0.125, 0.11, 0.022, 0.09, ink);
    }
  }
  for (const item of items) {
    if (avatar && ["reserve", "bag"].includes(item.slot)) continue;
    const id = item.id || "";
    const seed = Array.from(id).reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) >>> 0, 3);
    const color = [
      "#2aafc9",
      "#f58036",
      "#4779bb",
      "#d2c344",
      "#c25168",
      "#52997e",
      "#e74327",
      "#e5eee7",
      "#526389",
    ][seed % 9];
    const trim = seed % 2 ? ink : snow;
    const back = item.slot === "strap";
    switch (item.kind) {
      case "top":
      case "jacket":
      case "middle": {
        const layer = { top: 0, middle: 0.011, jacket: 0.021 }[item.kind],
          long = item.kind !== "top";
        shape(
          0,
          0.933,
          0,
          [
            [0, 0.165 + layer, 0.107 + layer],
            [0.12, 0.154 + layer, 0.111 + layer],
            [0.365, 0.197 + layer, 0.13 + layer],
            [0.468, 0.219 + layer, 0.125 + layer],
            [0.515, 0.076, 0.085],
          ],
          color,
        );
        body(0, 0.954, 0.119 + layer, 0.005, 0.432, 0.012, trim);
        for (const side of both) {
          body(
            0.215 * side,
            long ? 0.901 : 1.216,
            0,
            0.067,
            0.219 + (long ? 0.31 : 0),
            0.078,
            color,
            -0.023 * side,
          );
          body(0.214 * side, long ? 0.9 : 1.212, 0, 0.069, 0.024, 0.077, trim);
        }
        if (item.kind === "jacket") body(0, 1.263, -0.119, 0.155, 0.209, 0.081, color);
        break;
      }
      case "bag": {
        const belt = item.capacityMl === 2000;
        const h = belt ? 0.111 : 0.34 + Math.min(0.33, item.capacityMl / 158000);
        body(0, 0.974, -0.171, 0.184, h, 0.127, color);
        body(0, 0.994, -0.268, 0.141, h * 0.61, 0.05, trim);
        body(0, 0.954 + h, -0.201, 0.18, 0.073, 0.128, ink);
        for (const side of both) {
          body(0.141 * side, 0.97, 0.094, 0.035, belt ? 0.065 : 0.473, 0.042, ink);
          if (!belt) body(0.128 * side, 1.115, 0.115, 0.049, 0.156, 0.036, color);
        }
        break;
      }
      case "shoes":
      case "crampons":
        for (const side of both) {
          const x = 0.104 * side;
          body(x, -0.018, 0.046, 0.069, 0.042, 0.154, ink);
          if (item.kind === "shoes") {
            body(x, 0.012, 0.049, 0.065, 0.109, 0.147, color);
            for (let i = 0; i < 3; i++)
              body(x, 0.089 - i * 0.007, 0.061 + i * 0.026, 0.057, 0.013, 0.009, trim);
          } else {
            for (let i = 0; i < 6; i++)
              body(x + (i % 2 ? 0.043 : -0.043), -0.048, -0.067 + 0.047 * i, 0.013, 0.06, 0.014, steel);
            body(x, 0.026, 0.087, 0.072, 0.054, 0.03, sun);
          }
        }
        break;
      case "bottle": {
        const x = item.slot === "hand" ? 0.249 : 0.115,
          y = item.slot === "hand" ? 0.771 : 1.101,
          z = item.slot === "hand" ? 0.093 : 0.143;
        const h = 0.14 + 0.102 * Math.min(2, item.capacityMl / 500);
        // A shared profile keeps the fabric, marking and neck flush.
        const blue = "#5abada",
          lid = id.includes("42") ? sun : color;
        shape(
          x,
          y,
          z,
          [
            [0, 0, 0],
            [0.025 * h, 0.029, 0.027],
            [0.15 * h, 0.04, 0.036],
            [0.49 * h, 0.041, 0.039],
            [0.535 * h, 0.041, 0.039],
            [0.83 * h, 0.037, 0.036],
            [0.88 * h, 0.034, 0.033],
            [0.88 * h, 0.038, 0.038],
            [0.88 * h + 0.018, 0.038, 0.038],
            [0.88 * h + 0.024, 0.03, 0.03],
            [0.88 * h + 0.025, 0.022, 0.022],
            [0.88 * h + 0.045, 0.022, 0.022],
            [0.88 * h + 0.049, 0.017, 0.017],
            [0.88 * h + 0.049, 0, 0],
          ],
          [blue, blue, blue, snow, blue, blue, ink, ink, ink, ink, lid, lid, lid],
        );
        break;
      }
      case "harness":
        body(0, 0.92, 0, 0.216, 0.073, 0.147, color);
        for (const side of both) body(side * 0.104, 0.752, 0, 0.114, 0.051, 0.114, ink);
        body(0, 0.88, 0.15, 0.035, 0.097, 0.015, steel);
        break;
      case "poles":
      case "axe":
        for (const side of item.kind === "poles" ? both : [1]) {
          const x = side * (back ? 0.173 : 0.254),
            z = back ? -0.269 : 0.101,
            y = back ? 0.53 : 0;
          const h = item.kind === "axe" ? 0.83 : 1.08;
          body(x, y, z, 0.013, h, 0.014, color);
          body(x, y + h - 0.21, z, 0.023, 0.215, 0.024, ink);
          if (item.kind === "axe") body(x - 0.115, y + h - 0.026, z, 0.137, 0.04, 0.022, steel);
          else body(x, y + 0.045, z, 0.04, 0.023, 0.04, ink);
        }
        break;
      case "rope":
        for (let i = 0; i < 11; i++)
          for (let j = 0; j < 20; j++) {
            const a = (j * tau) / 20;
            body(
              0.143 * Math.cos(a),
              1.16 + 0.174 * Math.sin(a),
              -0.28 - 0.007 * i,
              0.03,
              0.067,
              0.012,
              i % 3 ? sun : color,
            );
          }
        break;
      case "binoculars":
        for (const side of both) {
          const x = side * 0.035;
          body(x, 1.08, 0.157, 0.036, 0.105 + (item.zoom || 4) * 0.005, 0.035, ink);
          body(x, 1.08, 0.157, 0.037, 0.019, 0.036, "#64bad7");
        }
        body(0, 1.15, 0.157, 0.052, 0.045, 0.02, color);
        break;
      case "lamp":
        body(0, 1.642, 0, 0.125, 0.043, 0.138, color);
        body(0, 1.638, 0.136, 0.047, 0.061, 0.033, ink);
        body(0, 1.646, 0.167, 0.031, 0.044, 0.013, "#fff9c1");
        break;
      case "meal":
        body(0, 0.01, 0, 0.12, 0.074, 0.12, steel);
        body(0, 0.063, 0, 0.113, 0.039, 0.114, sun);
        break;
      default: {
        const n = item.id === "piles-aaa" ? 3 : 1;
        for (let i = 0; i < n; i++) {
          const x = 0.228 + i * 0.023,
            w = n > 1 ? 0.01 : 0.039,
            h = 0.076 + Math.min(0.085, item.massG / 1200);
          body(x, 0.822, 0.106, w, h, 0.025, color);
          body(x, 0.822 + h * 0.45, 0.106, w + 0.002, h * 0.22, 0.027, trim);
          body(x, 0.821 + h, 0.106, w * 0.87, 0.01, 0.02, steel);
        }
      }
    }
  }
  return triangles;
}

export function inspect(canvas, avatar, items) {
  const triangles = previewMesh(avatar, items);
  const c = canvas.getContext("2d");
  let angle = avatar ? 0.37 : 2.55,
    px;
  function draw() {
    const sn = Math.sin(angle),
      cs = Math.cos(angle);
    const transform = ([x, y, z]) => [
      x * cs + z * sn,
      -0.99 * y + 0.14 * (z * cs - x * sn),
      0.98 * (z * cs - x * sn) + 0.14 * y,
    ];
    const faces = triangles.map(([a, b, d, col]) => [transform(a), transform(b), transform(d), col]);
    const depth = ([a, b, d]) => a[2] + b[2] + d[2];
    faces.sort((a, b) => depth(a) - depth(b));
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const [a, b, d] of faces)
      for (const [x, y] of [a, b, d]) {
        x0 = Math.min(x, x0);
        x1 = Math.max(x, x1);
        y0 = Math.min(y, y0);
        y1 = Math.max(y, y1);
      }
    c.resetTransform();
    c.clearRect(0, 0, canvas.width, canvas.height);
    if (!faces.length) return;
    const k = 0.88 * Math.min(canvas.width / (x1 - x0), canvas.height / (y1 - y0));
    c.translate(canvas.width / 2, canvas.height / 2);
    c.scale(k, k);
    c.translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
    c.lineWidth = 0.85 / k;
    for (const [a, b, d, col] of faces) {
      const u = b.map((v, i) => v - a[i]),
        v = d.map((n, i) => n - a[i]);
      const x = u[1] * v[2] - u[2] * v[1],
        y = u[2] * v[0] - u[0] * v[2],
        z = u[0] * v[1] - u[1] * v[0];
      const light = (x * 0.44 + y * 0.58 - z * 0.65) / Math.max(1e-12, Math.hypot(x, y, z));
      c.fillStyle = c.strokeStyle = paint(col, 0.67 + 0.42 * (z > 0 ? -light : light));
      c.beginPath();
      c.moveTo(a[0], a[1]);
      c.lineTo(b[0], b[1]);
      c.lineTo(d[0], d[1]);
      c.closePath();
      c.fill();
      c.stroke();
    }
  }
  draw();
  canvas.onpointerdown = (e) => {
    px = e.clientX;
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (px == null) return;
    angle += (e.clientX - px) * 0.021;
    px = e.clientX;
    draw();
  };
  canvas.onlostpointercapture = canvas.onpointerup = () => {
    px = null;
  };
}

export function departureInfo(paths, start) {
  const path = paths?.[start];
  if (!path) return "Chargement des conditions du trajet…";
  if (!path.open)
    return (
      "Trajet bloqué dans le jeu. " +
      (path.reason || "Vérifie les conditions.") +
      (Object.values(paths).some(p => p?.open) ? " Choisis un autre départ." : "")
    );
  return (
    "GPS vers La Rencluse · " +
    (path.distance < 1000
      ? Math.round(path.distance) + " m"
      : (path.distance / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " km") +
    " · " +
    (path.night ? "Nuit" : "Jour") +
    (path.known ? "" : " · Météo partielle")
  );
}

export function createAvatar(existing, cap = false, signal) {
  if (signal?.aborted) return null;
  const a = {
    id: crypto.randomUUID(),
    name: "",
    female: false,
    skin: 1,
    hair: 0,
    style: 1,
    beard: false,
    shorts: 0,
    cap: false,
    ...existing,
  };
  const dialog = document.createElement("dialog");
  dialog.className = "av-dialog av-create";
  dialog.setAttribute("aria-label", "Créer mon aventurier");
  const colors = (key, caption, list) =>
    "<fieldset><legend>" +
    caption +
    "</legend>" +
    list
      .map(
        (color, i) =>
          '<label style="--swatch:' +
          color +
          '"><input type="radio" name="' +
          key +
          '" value="' +
          i +
          '" aria-label="' +
          caption +
          " " +
          (i + 1) +
          '" ' +
          (i === a[key] ? "checked" : "") +
          "></label>",
      )
      .join("") +
    "</fieldset>";
  dialog.innerHTML =
    `<form method="dialog"><header><h2>Mon aventurier</h2><button value="cancel" type="button" aria-label="Annuler">×</button></header>
   <div class="av-scroll">
   ${existing ? "" : '<label class="av-departure">Point de départ<select name="approach"><option value="near">La Rencluse · dernier virage</option><option value="trail">Sentier de La Rencluse</option><option value="parking">Parking de La Besurta</option></select></label>'}
   <div class="av-character"><canvas width="384" height="960" aria-label="Aperçu 3D, faire glisser pour tourner"></canvas>
   <section><label>Nom public<input name="nick" placeholder="Aventurier" maxlength="24" autocomplete="off" value="` +
    esc(a.name) +
    `"></label>
   <small>Ce nom sera visible des autres joueurs en multijoueur.</small>
   <label>Morphologie<select name="female"><option value="0">Masculine</option><option value="1">Féminine</option></select></label>
   <label>Cheveux<select name="style"><option value="0">Rasés</option><option value="1">Courts</option><option value="2">Queue de cheval</option><option value="3">Mi-longs</option></select></label>
   <label><input type="checkbox" name="beard"> Barbe</label>` +
    (cap ? '<label><input type="checkbox" name="cap"> Casquette légendaire</label>' : "") +
    colors("skin", "Peau", skin) +
    colors("hair", "Cheveux", hair) +
    colors("shorts", "Sous-vêtements", shorts) +
    `</section></div>
   <p class="av-note">Les choix d’apparence n’influencent pas l’effort.</p></div>
   <footer><button type="button" value="cancel">Annuler</button><button type="submit" class="av-primary" value="ok">` +
    (existing ? "Enregistrer" : "Commencer l’aventure") +
    `</button></footer></form>`;
  document.body.append(dialog);
  const form = dialog.querySelector("form"),
    f = form.elements;
  let paths, departure, retry;
  if (f.approach) {
    departure = document.createElement("small");
    departure.setAttribute("aria-live", "polite");
    f.approach.parentElement.append(departure);
    const check = () => {
      if (!dialog.isConnected) return;
      try {
        paths = JSON.parse(window.pyren3dCourse(JSON.stringify({ action: "adventure", op: "departures" })));
      } catch {}
      // Loading route conditions must not silently change the selected climb.
      departure.textContent = departureInfo(paths, f.approach.value);
      if (!paths?.near || !paths?.trail || !paths?.parking) retry = setTimeout(check, 1500);
    };
    check();
  }
  f.female.value = Number(a.female);
  f.style.value = a.style;
  f.beard.checked = a.beard;
  if (f.cap) f.cap.checked = a.cap;
  const sync = () => {
    for (const key of ["skin", "hair", "shorts", "style"]) a[key] = Number(f[key].value);
    a.female = !!Number(f.female.value);
    if (f.approach) {
      a.nearHut = f.approach.value === "near";
      a.approach = f.approach.value !== "parking";
      departure.textContent = departureInfo(paths, f.approach.value);
    }
    a.name = f.nick.value.trim() || "Aventurier";
    a.beard = f.beard.checked;
    a.cap = !!f.cap?.checked;
    inspect(dialog.querySelector("canvas"), a, []);
  };
  form.addEventListener("change", sync);
  form.addEventListener("submit", sync);
  dialog.addEventListener("keydown", (event) => event.stopPropagation());
  const cancel = () => dialog.close("cancel");
  dialog.querySelectorAll("[value=cancel]").forEach((b) => (b.onclick = cancel));
  signal?.addEventListener("abort", cancel, { once: true });
  if (!signal) window.addEventListener("hashchange", cancel, { once: true });
  sync();
  dialog.showModal();
  return new Promise(
    (resolve) =>
      (dialog.onclose = () => {
        clearTimeout(retry);
        signal?.removeEventListener("abort", cancel);
        window.removeEventListener("hashchange", cancel);
        dialog.remove();
        resolve(dialog.returnValue === "ok" ? a : null);
      }),
  );
}
