// A compact, on-demand 3D turntable. Keep the lightweight models for single
// articles and browsers where the trail skeleton has not loaded yet.
import { addGear, geometry } from "./gear-models.js";
import { renderMesh, viewAngles } from "./gear-render.js";
import { esc } from "./course.js";
import { product } from "./race-catalog.js";
const skin = ["#ffe0bc", "#e8b183", "#c9885a", "#a46240", "#74432f", "#44291e"];
const hair = ["#291d1a", "#5d3925", "#a5572d", "#cda86d", "#ddc39e", "#a2a3a6"];
const shorts = ["#1b2b40", "#e05c32", "#168278", "#7146a1", "#9f3356", "#3564ac"];
const steel = "#a9c5d5",
  ink = "#192532",
  sun = "#ff9346";
const layers = ["top", "middle", "jacket"];
const visible = new Set(["hand", "pocket", "flaskright", "strap", "worn"]);

// Only a local turntable supplies an avatar id. A room portrait (even one
// with missing data) must never borrow a local player's private equipment.
function runnerMesh(avatar, guest, trial, part = "body") {
  const snapshot = globalThis.wasmBindings?.adventurePortrait;
  if (!snapshot || (!avatar?.id && !guest)) return;
  const mesh = snapshot(avatar?.id || "", guest ? JSON.stringify(guest) : "",
    trial?.id || "", trial?.slot || "", part);
  if (!mesh) return;
  const [positions, indices, paint] = mesh;
  if (!indices.length) return;
  const colors = new Uint32Array(indices.length / 3);
  for (let i = 0, j = 0; i < indices.length; i += 3, j++) {
    const a = paint[indices[i]], b = paint[indices[i + 1]], c = paint[indices[i + 2]];
    const r = Math.round(((a >> 16) + (b >> 16) + (c >> 16)) / 3);
    const g = Math.round((((a >> 8) & 255) + ((b >> 8) & 255) + ((c >> 8) & 255)) / 3);
    const b0 = Math.round(((a & 255) + (b & 255) + (c & 255)) / 3);
    colors[j] = (r << 16) | (g << 8) | b0;
  }
  return { positions, indices, colors, paint, projected: new Float32Array(positions.length) };
}

export function npcLook(style, shirt, shoes = "") {
  const models = Array(14).fill("");
  models[0] = shirt;
  models[1] = shoes;
  return { style, models, top: product(shirt)?.vetement?.type_iso9920 || null,
    shorts: "", light: 0, zoom: 0, harness: false };
}

export function runnerHead(look, asleep) {
  const mesh = runnerMesh(null, look, null, asleep ? "asleep" : "head");
  return mesh && avatarFaces(mesh);
}

export function avatarFaces(mesh) {
  if (!mesh.indices) return mesh;
  const { indices, positions, colors } = mesh;
  const points = Array.from({ length: positions.length / 3 }, (_, i) =>
    [positions[3*i], positions[3*i+1], positions[3*i+2]]);
  return Array.from(colors, (color, i) => [
    points[indices[3*i]], points[indices[3*i+1]], points[indices[3*i+2]],
    "#" + color.toString(16).padStart(6, "0"),
  ]);
}

// Decode the public appearance once for the room and the fallback turntable.
// The two pockets and hands are independent even when only the right is used.
export function roomLook(look) {
  const [female, tone, hair, style, beard, fabric, cap] = look.style;
  const avatar = { female, skin:tone, hair, style, beard, shorts:fabric, cap };
  const [shirt, shoes, lamp, bag, left, right, palmL, palmR, spikes, poles, axe,
    packedSpikes, packedPoles, packedAxe] = look.models;
  const items = [];
  function add(id, kind, slot = "worn", side) {
    if (id) items.push({ id, kind, slot, side });
  }
  const layer = product(shirt)?.vetement?.couche;
  add(shirt, layer === "externe" ? "jacket" : ["intermediaire","isolante"].includes(layer) ? "middle" : "top");
  add(shoes, "shoes");
  add(lamp, "lamp");
  add(bag, "bag");
  add(left, "bottle", "pocket");
  add(right, "bottle", "flaskright");
  if (!poles) {
    for (const [id, side] of [[palmL,"left"],[palmR,"right"]]) {
      add(id, id === axe ? "axe" : product(id)?.hydratation ? "bottle" :
        id?.startsWith("corde-") ? "rope" : "food", "hand", side);
    }
    if (axe !== palmL && axe !== palmR) add(axe, "axe", "hand", "right");
  }
  add(spikes, "crampons");
  add(poles, "poles", "hand");
  add(packedSpikes, "crampons", "strap");
  add(packedPoles, "poles", "strap");
  add(packedAxe, "axe", "strap");
  add(look.shorts, "shorts");
  if (look.harness) add("baudrier", "harness");
  return { avatar, items, shirt, shoes, bag, poles: poles || packedPoles,
    tone: skin[tone], fabric: shorts[fabric] };
}

export function visitorMesh(look) {
  const mesh = runnerMesh(null, look);
  if (mesh) return mesh;
  const { avatar, items } = roomLook(look);
  return previewMesh(avatar, items);
}

export function fittingItem(item) {
  const slot = [item.slot, item.defaultSlot, ...(item.slots || [])].find(s => visible.has(s)) || "worn";
  return { ...item, slot };
}

function dressed(items, trial) {
  const clothes = items.filter(i => i.qty !== 0 && visible.has(i.slot));
  const top = trial && layers.includes(trial.kind) ? trial : clothes.reduce((best, i) =>
    layers.indexOf(i.kind) > layers.indexOf(best?.kind) ? i : best, null);
  const worn = clothes.filter(i => {
    if (layers.includes(i.kind)) return i === top;
    if (!trial) return true;
    if (i.id === trial.id) return false;
    if (i.slot !== trial.slot) return true;
    if (i.slot === "hand") return !["poles","rope"].includes(trial.kind)
      && !["poles","rope"].includes(i.kind) && i.side !== (trial.side || (trial.kind === "axe" ? "right" : "left"));
    return !["pocket","flaskright"].includes(i.slot) && i.kind !== trial.kind;
  });
  if (trial) worn.push(trial);
  return worn;
}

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
  const occupied = new Set();
  for (const item of items) {
    if (avatar && item.slot && !visible.has(item.slot)) continue;
    if (avatar && item.slot === "strap" && item.kind === "crampons") {
      // Rotate the soles vertically against the back of the pack.
      const pair = [];
      addGear(geometry(pair), item, true);
      const attach = ([x, y, z]) => [x, 1.24 - z, y - 0.35];
      for (const [a, b, c, color] of pair) triangles.push([attach(a), attach(b), attach(c), color]);
    } else if (avatar && (item.slot === "hand" || item.slot === "pocket" || item.slot === "flaskright") && item.kind !== "poles") {
      const second = item.slot === "hand" && item.side ? item.side === "right" : item.slot === "flaskright" || occupied.has(item.slot);
      const held = [];
      addGear(geometry(held), item, true);
      if (!second) triangles.push(...held);
      if (second || item.qty > 1) {
        const mirror = ([x, y, z]) => [-x, y, z];
        for (const [a, b, c, color] of held) triangles.push([mirror(a), mirror(c), mirror(b), color]);
      }
      occupied.add(item.slot);
    } else addGear(mesh, item, !!avatar);
  }
  return triangles;
}

export function inspect(canvas, avatar, items, trial) {
  const mesh = avatar
    ? runnerMesh(avatar, null, trial) || previewMesh(avatar, dressed(items, trial))
    : previewMesh(null, items);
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

export function avatarForm(existing) {
  return `<form method="dialog">
    <header>
      <h2 id="av-create-title">${existing ? "Modifier mon pseudo" : "Nouvelle aventure"}</h2>
      <button value="cancel" type="button" aria-label="Fermer">×</button>
    </header>
    <div class="av-scroll">
      <label>Pseudo
        <input name="nick" placeholder="Aventurier" maxlength="24" autocomplete="off"
          aria-describedby="av-nick-info" value="${esc(existing?.name ?? "")}">
      </label>
      <small id="av-nick-info">Les autres joueurs verront ce pseudo en multijoueur.</small>
      ${existing ? "" : `<small>Premier objectif · Hospice de France</small>
        <small>Rejoins le refuge pour recevoir ton équipement. Tu disposes de 300 gouttes.</small>`}
    </div>
    <footer>
      <button type="button" value="cancel">Annuler</button>
      <button type="submit" class="av-primary" value="ok">${existing ? "Enregistrer" : "Commencer l’aventure"}</button>
    </footer>
  </form>`;
}

export function createAvatar(existing, signal) {
  if (signal?.aborted) return null;
  const dialog = document.createElement("dialog");
  dialog.className = "av-dialog av-create";
  dialog.setAttribute("aria-labelledby", "av-create-title");
  dialog.innerHTML = avatarForm(existing);
  document.body.append(dialog);
  const form = dialog.querySelector("form"),
    f = form.elements;
  dialog.addEventListener("keydown", (event) => event.stopPropagation());
  const cancel = () => dialog.close("cancel");
  dialog.querySelectorAll("[value=cancel]").forEach((b) => (b.onclick = cancel));
  signal?.addEventListener("abort", cancel, { once: true });
  if (!signal) window.addEventListener("hashchange", cancel, { once: true });
  dialog.showModal();
  return new Promise(
    (resolve) =>
      (dialog.onclose = () => {
        signal?.removeEventListener("abort", cancel);
        window.removeEventListener("hashchange", cancel);
        dialog.remove();
        if (dialog.returnValue !== "ok") return resolve(null);
        const name = f.nick.value.trim() || "Aventurier";
        if (existing) return resolve({ ...existing, name });
        resolve({
          id: crypto.randomUUID(),
          name,
          skin: 1,
          style: 1,
          hospice: true,
        });
      }),
  );
}
