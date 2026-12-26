import { esc } from "./course.js";
import { litres } from "./adventure-ui.js";
import { dropAction, storageItems } from "./adventure-drag.js";

const kinds = { bag: "Sac", jacket: "Veste", shorts: "Short" };
export function storageTabs(pack, active) {
  if (!pack.storage?.length) return "";
  return '<nav class="av-storage-tabs" aria-label="Rangement">' +
    [{ kind: "", id: "" }, ...pack.storage].map(({ kind, id }) =>
      `<button data-av="storage" data-id="${esc(id)}" aria-pressed="${(active || "") === id}">${kinds[kind] || "Personnage"}</button>`
    ).join("") + "</nav>";
}

export function storagePanel(pack, model, art) {
  const carrier = pack.items.find(i => i.id === model.id);
  const items = storageItems(pack).filter(i => i.qty && i.slot !== "worn");
  const locations = pack.storage.flatMap(m => m.zones);
  const sources = items.map(i => {
    const location = locations.find(z => z.slot === i.slot);
    const label = i.hose ? "Tuyau" : location?.label || "En main";
    return `<button data-av="stow" ${i.fromSlot ? `data-from="${esc(i.fromSlot)}"` : ""} data-id="${esc(i.id)}" aria-pressed="false">${art(i)}
      <span>${esc(i.name)}${i.qty > 1 ? " ×" + i.qty : ""}<small>${esc(label)} · ${i.fromSlot && i.qty > 1 ? "1 portion par geste · " : ""}${litres(i.volumeMl * i.qty).replace(" ", " ")}</small></span></button>`;
  }).join("");
  const pins = [], rows = [];
  for (const [index, z] of model.zones.entries()) {
    const stocked = items.filter(i => i.slot === z.slot);
    const used = z.slot === "bag" ? pack.usedMl : stocked.reduce((n, i) => n + i.volumeMl * i.qty, 0);
    const detail = stocked.map(i => i.name + (i.qty > 1 ? " ×" + i.qty : "")).join(", ");
    const free = stocked.length && !["bag","strap"].includes(z.slot) ? "Occupé" : z.ml ? litres(Math.max(0, z.ml - used)) + " libre" : carrier.straps.map(s => ({poles:"Bâtons", axe:"Piolet", crampons:"Crampons"})[s]).join(", ");
    const restriction = ["pocket", "flaskright"].includes(z.slot) ? "Flasque uniquement · 500 ml max" : "";
    const hint = z.quick ? "En marche" : z.seconds ? "Arrêt " + z.seconds + " s" : "Sac retiré";
    const attrs = `data-zone="${z.slot}" data-quick="${z.quick}" title="${esc([z.label, restriction, detail, free, hint].filter(Boolean).join(" · "))}"`;
    pins.push(`<button hidden ${attrs} aria-label="${esc(z.label)}">${index + 1}</button>`);
    rows.push(`<button ${attrs}><b>${index + 1}</b><span>${esc(z.label)}<small>${restriction || esc(free)} · ${hint}</small>
      ${detail ? `<em>${esc(detail)}</em>` : ""}</span></button>`);
  }
  return `<section class="av-storage" data-inventory>
    <div class="av-list" aria-label="Objets à ranger">${sources || "<p>Aucun objet à ranger.</p>"}</div>
    <div class="av-storage-view">
      <strong>${esc(carrier.name)}</strong>
      <div class="av-turn"><canvas width="600" height="540" tabindex="0" aria-label="Tourner avec le doigt ou les flèches"></canvas>${pins.join("")}</div>
      <div class="av-face"><button data-angle="0">Face</button><button data-angle="1">Dos</button></div>
      <small aria-live="polite">${model.hose ? "Poche à eau avec tuyau · " : ""}Glisse un objet ou sélectionne-le puis choisis une zone.</small>
    </div>
    <div class="av-zones" aria-label="Emplacements">${rows.join("")}</div>
  </section>`;
}

// Anchors use the same metre coordinates as addGear, with +Z facing the chest.
function anchors(item) {
  const belt = item.capacityMl === 2000;
  const h = 0.34 + Math.min(0.33, item.capacityMl / 158000);
  return {
    bag: belt ? [0, 1, -.185] : [0, .985 + h, -.204],
    hose: [-.112, 1.393, .132],
    pocket: belt ? [.138, .993, .105] : [.128, 1.21, .155],
    flaskright: [-.128, 1.21, .155], waist: [0, 1.004, .146],
    sideleft: [.201, 1.028, -.165], sideright: [-.201, 1.028, -.165],
    rear: [0, 1 + h * .38, -.323], strap: [-.131, 1.01 + h * .61, -.308],
    jacket: [.101, 1.292, .155], coatleft: [.122, 1.057, .128], coatright: [-.122, 1.057, .128],
    shortleft: [.141, .789, .111], shortright: [-.141, .789, .111], shortback: [0, .898, -.15],
  };
}

let storageObserver;
export async function mountStorage(root, pack, ui, commit, notice) {
  const item = pack.items.find(i => i.id === ui.storage);
  const canvas = root.querySelector(".av-turn canvas");
  const items = storageItems(pack);
  const targets = root.querySelectorAll("[data-zone]");
  storageObserver?.disconnect();
  const resize = new ResizeObserver(() => {
    if (!root.isConnected) return resize.disconnect();
    const rect = canvas.getBoundingClientRect();
    const height = Math.round(canvas.width * rect.height / rect.width);
    if (height > 0 && Number.isFinite(height) && height !== canvas.height && render) {
      canvas.height = height;
      render(ui.yaw || 0);
    }
  });
  let render, source;
  function select(button) {
    source = items.find(i => i.id === button.dataset.id && i.fromSlot === button.dataset.from);
    for (const b of root.querySelectorAll("[data-av=stow]")) b.setAttribute("aria-pressed", String(b === button));
    for (const el of targets) {
      const result = dropAction(source, el.dataset.zone);
      el.dataset.drop = result && !result.error ? "ready" : "blocked";
    }
    root.querySelector("[aria-live]").textContent = source.name + (source.fromSlot ? " ×1" : "") + (root.querySelector("[data-drop=ready]") ?
      " · Choisis un emplacement éclairé." : " · Aucune place compatible ici.");
  }
  root.addEventListener("click", e => {
    const button = e.target.closest("button");
    if (!button || pack.busyS) return;
    if (button.dataset.av === "stow") return select(button);
    if (!button.dataset.zone) return;
    if (!source) return notice(button.title);
    const result = dropAction(source, button.dataset.zone);
    if (!result || result.error) return notice(result?.error || "Emplacement incompatible ou déjà utilisé.");
    commit(result.op, result.data, result.message);
  });
  const [{previewMesh}, {geometry}, {renderMesh}] = await Promise.all([
    import("./adventure-avatar.js"), import("./gear-models.js"), import("./gear-render.js"),
  ]);
  if (!root.isConnected) return;
  const mesh = previewMesh(null, [item]);
  const { body, box, line } = geometry(mesh);
  const pins = [...root.querySelectorAll(".av-turn [data-zone]")];
  const points = anchors(item);
  for (const pin of pins) {
    const slot = pin.dataset.zone;
    const [x,y,z] = points[slot];
    const held = items.find(i => i.qty && i.slot === slot);
    if (slot === "hose") {
      line([[-.092, .995+item.capacityMl/158000+.32, -.18], [-.137, 1.482, -.052], [-.112, 1.411, .152], [-.09,1.323,.172]], .008, held ? "#5bd9ee" : "#7092a5");
    } else if (slot === "pocket" || slot === "flaskright") {
      if (held) {
        body(x,y-.04,z,.037,.14,.031,"#5bd9ee");
        box(x,y+.105,z,.035,.021,.036,"#ff9959");
      }
    } else if (!["bag","strap","rear","sideleft","sideright"].includes(slot)) {
      const w = slot === "waist" ? .094 : .059;
      body(x,y-.046,z,w,.085,.023,held ? "#22766f" : "#274559");
      line([[x-w,y+.025,z*1.1],[x+w,y+.025,z*1.1]],.004,"#ebb574");
    }
  }
  const pitch = .17;
  function draw(yaw) {
    ui.yaw = yaw;
    const project = renderMesh(canvas, mesh, yaw, pitch);
    for (const pin of pins) {
      const point = points[pin.dataset.zone];
      const [x,y] = project(point);
      const side = pin.dataset.zone.startsWith("side");
      pin.hidden = side ? Math.sign(point[0])*Math.sin(yaw) > .25 : Math.sign(point[2])*Math.cos(yaw) < -.05;
      pin.style.left = x*100+"%";
      pin.style.top = y*100+"%";
    }
    root.querySelectorAll("[data-angle]").forEach(b=>b.setAttribute("aria-pressed",String((Math.cos(yaw)<0) === !!Number(b.dataset.angle))));
  }
  for (const b of root.querySelectorAll("[data-angle]")) b.onclick = () => draw(Number(b.dataset.angle)*Math.PI);
  let start, frame;
  canvas.onpointerdown = e => {
    canvas.setPointerCapture(e.pointerId);
    start = { x:e.clientX, angle:ui.yaw };
  };
  canvas.onpointermove = e => {
    if (!start) return;
    const angle = start.angle+(e.clientX-start.x)*.02;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(()=>draw(angle));
  };
  canvas.onlostpointercapture = () => { start = null; };
  canvas.onkeydown = e => {
    if (!["ArrowLeft","ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    draw(ui.yaw + (e.key==="ArrowLeft" ? -1 : 1)*Math.PI/8);
  };
  render = draw;
  storageObserver = resize;
  resize.observe(canvas);
  draw(ui.yaw || 0);
}
