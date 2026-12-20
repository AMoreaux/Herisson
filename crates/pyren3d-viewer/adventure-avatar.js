// A compact, on-demand 3D turntable. The preview has no dependency on
// account data, the Course wardrobe or the live simulation.
import { addGear, geometry } from "./gear-models.js";
import { renderMesh, viewAngles } from "./gear-render.js";
import { esc } from "./course.js";
const skin = ["#ffe0bc", "#e8b183", "#c9885a", "#a46240", "#74432f", "#44291e"];
const hair = ["#291d1a", "#5d3925", "#a5572d", "#cda86d", "#ddc39e", "#a2a3a6"];
const shorts = ["#1b2b40", "#e05c32", "#168278", "#7146a1", "#9f3356", "#3564ac"];
const steel = "#a9c5d5",
  ink = "#192532",
  sun = "#ff9346";
export function previewMesh(avatar, items = []) {
  const triangles = [];
  const mesh = geometry(triangles);
  const { profile: shape, body } = mesh;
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
    if (a.style === 3) for (const side of both) body(0.092 * side, 1.452, -0.044, 0.045, 0.275, 0.093, hairTone);
    if (a.cap) {
      body(0, 1.682, 0, 0.124, 0.087, 0.134, sun);
      body(0, 1.676, 0.125, 0.11, 0.022, 0.09, ink);
    }
  }
  for (const item of items) {
    if (avatar && ["reserve", "bag"].includes(item.slot)) continue;
    addGear(mesh, item, !!avatar);
  }
  return triangles;
}

export function inspect(canvas, avatar, items) {
  const mesh = previewMesh(avatar, items);
  let [angle, pitch] = avatar ? [0.37, 0.14] : viewAngles(items[0]?.kind);
  let px = null,
    frame;
  const draw = (quality = 1) => {
    if (canvas.onpointerdown === start) renderMesh(canvas, mesh, angle, pitch, quality);
  };
  function start(e) {
    px = e.clientX;
    canvas.setPointerCapture(e.pointerId);
  }
  canvas.onpointerdown = start;
  draw(avatar ? 1 : 2);
  canvas.onkeydown = (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    angle += e.key === "ArrowRight" ? Math.PI / 8 : -Math.PI / 8;
    draw(avatar ? 1 : 2);
  };
  canvas.onpointermove = (e) => {
    if (px == null) return;
    angle += (e.clientX - px) * 0.021;
    px = e.clientX;
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = null;
        draw();
      });
  };
  canvas.onlostpointercapture = canvas.onpointerup = () => {
    if (px == null) return;
    px = null;
    cancelAnimationFrame(frame);
    frame = null;
    draw(avatar ? 1 : 2);
  };
}

export function thumbnail(canvas, item) {
  renderMesh(canvas, previewMesh(null, [item]), ...viewAngles(item.kind));
}

export function departureInfo(paths, start) {
  const path = paths?.[start];
  if (!path) return "Chargement des conditions du trajet…";
  if (!path.open)
    return (
      "Trajet bloqué dans le jeu. " +
      (path.reason || "Vérifie les conditions.") +
      (Object.values(paths).some((p) => p?.open) ? " Choisis un autre départ." : "")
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
