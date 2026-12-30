import { assetUrl } from "./public-assets.js";
// A compact, on-demand 3D turntable. Keep the lightweight models for single
// articles and browsers where the trail skeleton has not loaded yet.
import { addGear, geometry } from "./gear-models.js";
import { renderMesh, viewAngles } from "./gear-render.js";
import { loadStudio, studioMesh } from "./gear-studio.js";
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

// Use the same face in the turntable and in a room without a loaded trail rig.
// The neck belongs to the torso, which moves independently of the portrait.
export function previewHead(a, asleep = false, helmet = false) {
  const triangles = [], g = geometry(triangles);
  const { profile: shape, body } = g;
  const skinTone = skin[a.skin] ?? skin[1], hairTone = hair[a.hair] ?? hair[0];
  const cap = a.cap && !asleep;
  // The chin projects forwards, the skull curves back under the lamp band.
  shape(0, 0, 0, [
    [1.488, 0, 0, 0, 0.066],
    [1.501, 0.048, 0.056, 0, 0.044],
    [1.532, 0.082, 0.087, 0, 0.023],
    [1.583, 0.105, 0.117],
    [1.618, 0.106, 0.116, 0, -0.004],
    [1.652, 0.11, 0.123],
    [1.698, 0.103, 0.115],
    [1.735, 0.076, 0.088],
    [1.752, 0, 0],
  ], skinTone);
  shape(0, 1.566, 0.114, [[0, 0.014], [0.012, 0.017, 0.023], [0.055, 0.006]], skinTone, 8);
  if (a.beard) shape(0, 0, 0, [
    [1.47, 0, 0, 0, 0.065], [1.489, 0.056, 0.068, 0, 0.043],
    [1.529, 0.089, 0.096, 0, 0.019], [1.574, 0.107, 0.089],
  ], hairTone, 12);
  for (const s of [-1,1]) {
    shape(.104*s,1.596,0,[[-.03,0],[-.016,.014,.021],[.019,.016,.023],[.03,0]],skinTone,8);
    const brow = [[s*.02,1.635,.117],[s*.046,1.64,.11],[s*.071,1.632,.092]];
    g.rod(brow[0],brow[1],.004,hairTone,5,.006);
    g.rod(brow[1],brow[2],.006,hairTone,5,.001);
    if (asleep) g.rod([s*.023,1.597,.116],[s*.061,1.599,.1],.003,ink,5);
    else {
      const eye = (x,y,z,w,h,d,paint) => shape(s*x,y,z,
        [[-h,0],[-.68*h,w*.78,d*.7],[.52*h,w,d],[h,0]],paint,7);
      eye(.039,1.605,.106,.024,.013,.01,"#fff4e8");
      eye(.038,1.605,.114,.011,.012,.007,ink);
      eye(.034,1.609,.121,.003,.003,.002,"#fff4e8");
      g.rod([s*.017,1.611,.118],[s*.043,1.617,.115],.002,ink,5,.003);
      g.rod([s*.043,1.617,.115],[s*.067,1.612,.093],.003,ink,5,.001);
    }
    g.rod([0,1.545,.115],[s*.029,1.553,.108],.004,"#823d33",5,.002);
    if (a.style) shape(s*.092,1.607,.034,
      [[0,.006,.007],[.055,.019,.032],[.095,.015,.029],[.111,0]],hairTone,8);
  }
  if (a.style) {
    const covered = cap || helmet;
    shape(0, 0, -.004, [
      [1.579,.089,.061,0,-.062],
      [1.651,.114,.128],
      [1.69,.119,.134],
      [1.736,.104,.116,covered ? 0 : -.01,covered ? 0 : .015],
      [1.752,.069,.079,covered ? 0 : -.023,covered ? 0 : .02],
      [covered ? 1.76 : 1.77,0,0,-.031,.034],
    ],hairTone);
    if (!covered) {
      shape(0,0,.085,[[1.642,.006,.008,-.076],[1.68,.046,.039,-.056],
        [1.717,.073,.051,-.017],[1.759,.054,.03,.004],[1.776,0,0,.037]],hairTone,10);
      shape(.074,0,.056,[[1.633,.004,.006,.012],[1.675,.029,.045],
        [1.716,.04,.045,-.012],[1.757,0,0,-.05]],hairTone,8);
    }
  }
  if (a.style === 2) {
    shape(0,0,-.146,[[1.362,.008,.01,.024,.041],[1.461,.04,.039,.018,.02],
      [1.568,.052,.054,.004],[1.645,.046,.048,0,.009]],hairTone,10);
    g.rod([0,1.658,-.115],[0,1.619,-.143],.052,ink,10);
    g.rod([0,1.63,-.136],[0,1.621,-.144],.053,sun,10);
  }
  if (a.style === 3) for (const side of [-1,1]) body(.092*side,1.452,-.044,.045,.275,.093,hairTone);
  if (cap) {
    shape(0,1.677,0,[[0,.121,.137],[.024,.125,.139],[.074,.095,.102],[.096,0]],sun);
    body(0,1.673,.125,.11,.022,.09,ink);
  }
  return triangles;
}

export function previewMesh(avatar, items = []) {
  const triangles = [];
  const mesh = geometry(triangles);
  const { profile: shape, body } = mesh;
  const both = [-1, 1];
  if (avatar) {
    const a = avatar,
      f = a.female,
      skinTone = skin[a.skin] ?? skin[1],
      fabric = shorts[a.shorts] ?? shorts[0];
    const worn = new Set(items.filter(item => !item.slot || item.slot === "worn").map(item => item.kind));
    const shod = worn.has("shoes") || worn.has("climbingShoes");
    for (const side of both) {
      // Keep the ankle inside the shoe opening and contour the calf, knee and thigh together.
      if (!shod) body(side * 0.102, 0, 0.041, 0.053, 0.085, 0.118, skinTone);
      shape(side * 0.102, 0, 0, [
        [0.038, 0.035, 0.042],
        [0.13, 0.038, 0.046],
        [0.265, 0.057, 0.068, 0.006 * side, -0.009],
        [0.343, 0.061, 0.071, 0.008 * side, -0.006],
        [0.43, 0.052, 0.06, 0, 0.012],
        [0.48, 0.057, 0.067, 0, 0.019],
        [0.533, 0.062, 0.069, 0, 0.012],
        [0.675, 0.085, 0.09],
        [0.803, 0.092, 0.097, -0.01 * side],
        [0.87, 0.077, 0.089, -0.013 * side],
      ], skinTone, 12);
      body(side * 0.098, 0.744, 0, 0.101, 0.19, 0.102, fabric);
      shape(side * 0.24, 0, 0, [
        [0.862, 0.03, 0.032, 0, 0.042],
        [0.93, 0.032, 0.035, 0, 0.031],
        [1.052, 0.046, 0.047, side * 0.004],
        [1.13, 0.04, 0.043, side * 0.003, -0.015],
        [1.257, 0.051, 0.055, -side * 0.017],
        [1.36, 0.055, 0.059, -side * 0.045],
        [1.401, 0.035, 0.041, -side * 0.059],
        [1.416, 0, 0, -side * 0.075],
      ], skinTone, 12);
      body(side * 0.24, 0.779, 0.053, 0.033, 0.117, 0.044, skinTone, 0, -0.012);
      body(side * 0.218, 0.826, 0.083, 0.015, 0.047, 0.017, skinTone);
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
        [0.555, f ? 0.184 : 0.198, 0.109],
        [0.603, 0.12, 0.075],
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
    if (f && !layers.some(kind => worn.has(kind))) {
      body(0, 1.205, 0, 0.182, 0.161, 0.129, fabric);
      for (const side of both) body(0.109 * side, 1.331, 0.037, 0.026, 0.109, 0.065, fabric);
    }
    body(0, 1.413, 0, 0.061, 0.14, 0.064, skinTone);
    triangles.push(...previewHead(a, false, worn.has("helmet")));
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
      if (second || (item.portions?.[0]?.qty ?? item.qty) > 1) {
        const mirror = ([x, y, z]) => [-x, y, z];
        for (const [a, b, c, color] of held) triangles.push([mirror(a), mirror(c), mirror(b), color]);
      }
      occupied.add(item.slot);
    } else addGear(mesh, item, !!avatar);
  }
  return triangles;
}

export function stageZoomLabel(stage) {
  const action = stage.hasAttribute("data-expanded") ? "Réduire" : "Agrandir";
  const subject = stage.hasAttribute("data-fitting") ? "l’essayage" : "la vue 3D";
  stage.querySelector(".av-zoom-item").setAttribute("aria-label", action + " " + subject);
}

export function inspect(canvas, avatar, items, trial, ui) {
  let mesh = avatar
    ? runnerMesh(avatar, null, trial) || previewMesh(avatar, dressed(items, trial))
    : previewMesh(null, items);
  const bag = !avatar && items[0]?.kind === "bag";
  let [angle, pitch] = avatar ? [.51, -.025] : bag ? [.49, .1] : viewAngles(items[0]?.kind);
  const faces = canvas.closest?.(".av-outfit")?.querySelectorAll("[data-angle]");
  if (faces) angle = ui?.outfitYaw ?? .22;
  const initialAngle = angle, initialPitch = pitch;
  const stage = canvas.closest?.(".av-stage");
  const reset = stage?.querySelector(".av-reset-item");
  let px = null, py = null,
    frame;
  const draw = (quality = 1) => {
    if (canvas.onpointerdown !== start) return;
    renderMesh(canvas, mesh, angle, pitch, quality);
    if (faces) {
      if (ui) ui.outfitYaw = angle;
      for (const button of faces)
        button.setAttribute("aria-pressed", String((Math.cos(angle) < 0) === !!Number(button.dataset.angle)));
    }
  };
  function start(e) {
    if (!e.isPrimary || e.button !== 0 || canvas.closest?.("[data-dragging]")) return;
    px = e.clientX;
    py = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  }
  canvas.onpointerdown = start;
  for (const button of faces || []) button.onclick = () => {
    angle = Number(button.dataset.angle) * Math.PI;
    draw();
  };
  if (stage) {
    delete canvas.dataset.studio;
    reset.hidden = true;
    reset.onclick = () => {
      [angle, pitch] = mesh.angle || [initialAngle, initialPitch];
      reset.hidden = true;
      canvas.focus({ preventScroll:true });
      draw(avatar ? 1 : 2);
    };
    const zoom = stage.querySelector(".av-zoom-item");
    zoom.onclick = () => {
      const open = stage.toggleAttribute("data-expanded");
      zoom.setAttribute("aria-expanded", String(open));
      stageZoomLabel(stage);
      canvas.width = open ? 720 : 800;
      canvas.height = open ? 720 : 480;
      draw(avatar ? 1 : 2);
    };
  }
  draw(avatar ? 1 : 2);
  if (canvas.isConnected) {
    // The equipment view can reuse the folded poles from the inventory
    // thumbnail. Keep held tools on the trail rig, which owns their grip.
    const mounted = faces && items.some(i => i.qty && i.slot === "strap" && i.kind === "poles")
      && !items.some(i => i.qty && i.slot === "hand");
    const model = loadStudio(avatar ? undefined : items[0]?.kind);
    Promise.all([model, mounted ? loadStudio("poles") : null]).then(([studio, alpine]) => {
      if (!studio || !canvas.isConnected || canvas.onpointerdown !== start) return;
      const shades = avatar && { skin: skin[avatar.skin], hair: hair[avatar.hair], shorts: shorts[avatar.shorts] };
      const visibleItems = avatar ? dressed(items, trial) : items;
      if (avatar && items.some(i => i.slot === "hose" && i.qty)) visibleItems.push({ slot:"hose" });
      const closeUp = studioMesh(studio, avatar, visibleItems, shades, alpine);
      if (!closeUp) return;
      mesh = closeUp;
      if (mesh.angle) {
        angle += mesh.angle[0] - initialAngle;
        pitch += mesh.angle[1] - initialPitch;
      }
      canvas.dataset.studio = "ready";
      if (avatar && canvas.hasAttribute("data-model")) {
        canvas.width = 760;
        canvas.height = 1040;
      }
      draw(avatar ? 1 : 2);
    });
  }
  function turn(direction) {
    if (reset) reset.hidden = false;
    angle += direction * Math.PI / 8;
    draw(avatar ? 1 : 2);
  }
  canvas.onkeydown = (e) => {
    if (!avatar && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      if (reset) reset.hidden = false;
      pitch += (e.key === "ArrowUp" ? 1 : -1) * Math.PI / 12;
      draw(2);
      return;
    }
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    turn(e.key === "ArrowRight" ? 1 : -1);
  };
  canvas.onpointermove = (e) => {
    if (px == null) return;
    if (reset) reset.hidden = false;
    angle += (e.clientX - px) * 0.021;
    if (!avatar) pitch += (e.clientY - py) * .014;
    px = e.clientX;
    py = e.clientY;
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = null;
        draw();
      });
  };
  canvas.onpointercancel = canvas.onlostpointercapture = canvas.onpointerup = () => {
    if (px == null) return;
    px = null;
    cancelAnimationFrame(frame);
    frame = null;
    draw(avatar ? 1 : 2);
  };
  return turn;
}

// Share only the finished image between cards, the hotbar and the wardrobe.
// Spread initial renders across frames when a whole shelf enters the viewport.
const previews = new Map(), queue = new Map();
function copyPreview(canvas, image) {
  const ctx = canvas.getContext("2d");
  ctx.save();
  ctx.globalCompositeOperation = "copy";
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  ctx.restore();
  canvas.dataset.studio = "ready";
}

function drawPreviews() {
  const deadline = performance.now() + 6;
  for (const [canvas, { studio, item }] of queue) {
    queue.delete(canvas);
    if (!canvas.isConnected || canvas.dataset.preview !== item.id) continue;
    let image = previews.get(item.id);
    if (!image) {
      const mesh = studioMesh(studio, null, [item]);
      if (!mesh) {
        canvas.dataset.studio = "fallback";
        continue;
      }
      image = document.createElement("canvas");
      image.width = image.height = 240;
      renderMesh(image, mesh, ...mesh.angle);
      if (previews.size >= 48) previews.delete(previews.keys().next().value);
      previews.set(item.id, image);
    }
    copyPreview(canvas, image);
    if (performance.now() >= deadline) break;
  }
  if (queue.size) requestAnimationFrame(drawPreviews);
}

export function thumbnail(canvas, item) {
  if (canvas.isConnected) {
    canvas.dataset.preview = item.id;
    const cached = previews.get(item.id);
    if (cached) return copyPreview(canvas, cached);
    canvas.dataset.studio = "loading";
    loadStudio(item.kind).then(studio => {
      if (!canvas.isConnected || canvas.dataset.preview !== item.id) return;
      if (!studio) {
        canvas.dataset.studio = "fallback";
        return;
      }
      if (!queue.size) requestAnimationFrame(drawPreviews);
      queue.set(canvas, { studio, item });
    });
  }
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
      ${existing ? "" : `<div class="av-departure" role="radiogroup" aria-label="Personnage">
        <label>
          <img src="${esc(assetUrl("assets/athlete-sommet.webp"))}" alt="">
          <input type="radio" name="runner" value="male" checked>Coureur
        </label>
        <label>
          <img src="${esc(assetUrl("assets/athlete-cretes.webp"))}" alt="">
          <input type="radio" name="runner" value="female">Coureuse
        </label>
      </div>
      <small>Premier objectif · Hospice de France</small>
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
          female: f.runner.value === "female",
          skin: 1,
          style: 1,
          hospice: true,
        });
      }),
  );
}
