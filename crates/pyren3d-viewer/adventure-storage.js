import { esc } from "./course.js";
import { product } from "./race-catalog.js";
import { litres, num } from "./adventure-ui.js";
import { zoneAction, storageItems } from "./adventure-drag.js";

const kinds = { jacket: "Veste", shorts: "Short" };
export const bagLabel = (bag, fallback = "Sac") => bag?.capacityMl === 2000 ? "Ceinture" : fallback;
export const zoneLabel = (pack, slot) => pack?.storage?.flatMap(m => m.zones).find(z => z.slot === slot)?.label;
export function storageTabs(pack, active) {
  if (!pack.storage?.length) return "";
  const labels = { ...kinds, bag: bagLabel(pack, "Sac à dos") };
  return '<nav class="av-tabs av-storage-tabs" aria-label="Rangement">' +
    [{ kind: "", id: "" }, ...pack.storage].map(({ kind, id }) =>
      `<button data-av="storage" data-id="${esc(id)}" aria-pressed="${(active || "") === id}">${labels[kind] || "Tenue et objets"}</button>`
    ).join("") + "</nav>";
}

const itemLabel = i => i.name + (i.qty > 1 ? " ×" + i.qty : "");
const location = (pack, item) => zoneLabel(pack, item.slot) || "En main";
const access = z => z.quick ? "En marche" : z.seconds ? "Arrêt " + z.seconds + " s" : "Sac retiré";
const cargo = pack => storageItems(pack).filter(i => i.qty && i.slot !== "worn");

function selectedItem(items, stow) {
  if (!stow) return items[0];
  return items.find(i => i.id === stow.id && i.fromSlot === stow.fromSlot)
    || items.find(i => i.id === stow.id) || items[0];
}

// Access describes the destination on the trail. The move itself can take
// longer, e.g. retrieving a bar from the back before putting it in the short.
export function storageChoices(source, model) {
  return model.zones.map(zone => {
    const current = source?.slot === zone.slot;
    const result = source && !current && zoneAction(source, zone);
    const action = result?.op ? result : null;
    const reason = current ? "Emplacement actuel" : result?.error || "";
    return { zone, current, action, reason, seconds: action?.seconds || 0 };
  });
}

function zoneDetails(pack, zone, items) {
  const stocked = items.filter(i => i.slot === zone.slot);
  const used = zone.slot === "bag" ? pack.usedMl || 0 : stocked.reduce((n, i) => n + (i.volumeMl || 0) * i.qty, 0);
  const space = ["pocket", "flaskright"].includes(zone.slot) ? "Flasque uniquement · 500 ml max"
    : zone.slot === "strap" ? "Fixation extérieure"
    : stocked.length && zone.slot !== "bag" ? "Occupé" : litres(Math.max(0, zone.ml - used)) + " libre";
  return { space, description: [space, ...stocked.map(itemLabel)].join(" · ") };
}

function inventoryStats(pack) {
  const free = Math.max(0, pack.capacityMl - (pack.usedMl || 0));
  return `<div class="av-store-heading">
    <h3>Inventaire</h3>
    <div class="av-store-stats">
      <b aria-label="Charge portée · ${num(pack.massG)} g">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M8 7a4 4 0 1 1 8 0h3l3 14H2L5 7zm2 0a2 2 0 1 1 4 0z"/></svg>${num(pack.massG)} g</b>
      ${pack.capacityMl ? `<b aria-label="Volume utilisé · ${litres(pack.usedMl)} sur ${litres(pack.capacityMl)}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.8" d="M12 2 2 7v10l10 5 10-5V7zM2 7l10 5 10-5m-10 5v10"/></svg>
        ${num(pack.usedMl / 1000, 2)} / ${litres(pack.capacityMl)}</b>
        <span>${litres(free)} libres<br>${num(100 * free / pack.capacityMl)} % disponibles</span>` : "<span>Aucun sac porté</span>"}
    </div>
  </div>`;
}

function sourceTile(pack, item, art, selected) {
  const label = itemLabel(item) + " · " + location(pack, item);
  const badge = item.kind === "bottle" ? num(item.waterMl) + " ml" : item.qty > 1 ? "×" + num(item.qty) : "";
  return `<button data-av="stow" data-kind="${esc(item.kind)}" ${item.fromSlot ? `data-from="${esc(item.fromSlot)}"` : ""} data-id="${esc(item.id)}"
      aria-label="${esc(label)}" title="${esc(label)}" aria-pressed="${selected}">${art(item)}
      ${badge ? `<b>${badge}</b>` : ""}</button>`;
}

function storageDetail(pack, items, source, choices) {
  if (!source) return '<p>Aucun objet à ranger. Retrouve ta tenue et tes mains dans « Tenue et objets ».</p>';
  const carbs = source.carbsG ?? product(source.id)?.alimentation?.glucides_g;
  const facts = [
    source.kind === "bottle" && `${num(source.waterMl)} / ${num(source.capacityMl)} ml`,
    source.untreated && "Eau non traitée",
    carbs && num(carbs, 1) + " g de glucides",
    source.massG && num(source.massG) + " g",
    source.kind !== "bottle" && source.volumeMl && num(source.volumeMl) + " ml",
  ].filter(Boolean);
  const priority = choice => choice.current ? 0 : choice.action ? 1 : 2;
  const ordered = [...choices].sort((a,b) => priority(a) - priority(b));
  const rows = ordered.map(({zone, current, reason, action, seconds}) => {
    const {space, description} = zoneDetails(pack, zone, items);
    const desc = [description, reason].filter(Boolean).join(" · ");
    const hint = reason || space + (seconds && seconds !== zone.seconds ? " · Déplacement " + seconds + " s" : "");
    return `<button data-zone="${zone.slot}" data-quick="${zone.quick}" title="${esc(desc)}"
        aria-pressed="false" aria-disabled="${!action || !!pack.busyS}" ${current ? "data-current" : ""}>
      <i aria-hidden="true"></i><span>${esc(zone.label)}<small>${esc(hint)}</small></span>${action ? `<b>${access(zone)}</b>` : ""}
    </button>`;
  }).join("");
  return `<div class="av-store-item">
    <canvas width="240" height="240" aria-hidden="true"></canvas>
    <div aria-live="polite">
      <h3>${esc(itemLabel(source))}</h3>
      <span>${esc(facts.join(" · "))}</span>
      <small>Actuel · <b>${esc(location(pack, source))}</b>${source.fromSlot ? " · 1 portion par geste" : ""}</small>
    </div>
    <button data-av="pick" data-id="${esc(source.id)}" data-kind="${esc(source.kind)}">Fiche</button>
  </div>
  <div class="av-zone-heading"><b>Destination</b><span>${choices.length} zone${choices.length > 1 ? "s" : ""}</span></div>
  <div class="av-zones" role="group" aria-label="Destination">${rows}</div>`;
}

function transferLabel(choice, choices, busy) {
  if (busy) return "Action en cours";
  if (!choice) return choices.some(c => c.action) ? "Choisis une destination" : "Aucun déplacement possible";
  return "Déplacer vers " + choice.zone.label + (choice.seconds ? " · " + choice.seconds + " s" : "");
}

export function storagePanel(pack, model, art, name = "", ui = {}) {
  const carrier = pack.items.find(i => i.id === model.id);
  const items = cargo(pack);
  const source = selectedItem(items, ui.stow);
  const choices = storageChoices(source, model);
  const pins = model.zones.map(zone => {
    const contents = items.filter(i => i.slot === zone.slot);
    // A pin can be a handle when there is no ambiguity about what to pick up.
    const held = contents.length === 1 && contents[0];
    const handle = held ? `data-equipped="${esc(held.id)}" ${held.fromSlot ? `data-from="${esc(held.fromSlot)}"` : ""}` : "";
    const description = [zone.label, zoneDetails(pack, zone, items).description,
      held && "Glisser pour déplacer " + held.name].filter(Boolean).join(" · ");
    return `<button hidden data-zone="${zone.slot}" ${handle} title="${esc(description)}" aria-label="${esc(description)}">${held ? art(held) : ""}${esc(zone.label)}</button>`;
  });
  const title = kinds[model.kind] || bagLabel(pack);
  const owner = name && (/^[aeiouyàâéèêëîïôùûü]/i.test(name) ? " d’" : " de ") + name;
  return `<section class="av-storage" data-inventory><div class="av-storage-content">
    <div class="av-storage-view">
      <div class="av-storage-title"><h3>${title}${esc(owner)}</h3><span>${esc(carrier.name)}</span></div>
      <div class="av-storage-turn">
        <canvas width="720" height="640" tabindex="0" aria-label="Tourner avec le doigt ou les flèches"></canvas>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${model.zones.map(z =>
          `<g data-pin="${z.slot}"><line/><circle r=".1"/><circle class="av-aura" r=".1"/></g>`).join("")}</svg>
        ${pins.join("")}
      </div>
      <div class="av-face"><button data-angle="0">Face</button><button data-angle="1">Dos</button></div>
    </div>
    <div class="av-store">
      ${inventoryStats(pack)}
      <div class="av-drag-hint"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4M18 8l4 4-4 4"/></svg>Choisis une poche puis confirme, ou glisse l’objet directement.</div>
      <div class="av-list" role="group" aria-label="Objets à ranger">
        ${items.map(item => sourceTile(pack, item, art, source === item)).join("")}
        ${'<i aria-hidden="true"></i>'.repeat(Math.max(0, 10 - items.length))}
      </div>
      <div class="av-store-detail">${storageDetail(pack, items, source, choices)}</div>
    </div>
  </div>
    ${source ? `<button aria-live="polite" data-transfer disabled>${esc(transferLabel(null, choices, pack.busyS))}</button>` : ""}
  </section>`;
}

// Anchors share the model's metre coordinates, +Z facing the chest.
export function studioAnchors(item) {
  if (item.kind === "jacket") return {
    jacket: [.101, 1.292, .125], coatleft: [.122, 1.057, .091], coatright: [-.122, 1.057, .091],
  };
  if (item.kind === "shorts") return {
    shortleft: [.141, .789, .105], shortright: [-.141, .789, .105], shortback: [0, .898, -.14],
  };
  if (item.capacityMl === 2000) return {
    bag: [0,1.017,-.199], waist: [-.071,1.001,.157], pocket: [.112,1.07,.15],
  };
  const load = item.capacityMl >= 20000;
  return {
    pocket: [.106,1.352,.157], flaskright: [-.106,1.352,.157],
    waist: [.095,1.151,.194], hose: [-.122,1.399,.12],
    bag: load ? [0,1.42,-.31] : [0,1.36,-.175],
    rear: load ? [0,1.15,-.38] : [0,1.15,-.21],
    strap: load ? [-.133,1.21,-.35] : [-.112,1.21,-.19],
    sideleft: load ? [.203,1.1,-.24] : [.174,1.1,-.027],
    sideright: load ? [-.203,1.1,-.24] : [-.174,1.1,-.027],
  };
}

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

// Show the same flask as its inventory tile. The turntable uses the carrier's
// attachment points instead of the default position on the left shoulder.
function fitFlask(mesh, flask, [x, y, z]) {
  const place = ([a, b, c]) => [x + a - .115, y + b - 1.21, z + c - .143];
  for (const [a, b, c, color] of flask) mesh.push([place(a), place(b), place(c), color]);
}

function packTrim({line, box, body}, item, color) {
  const belt = item.capacityMl === 2000;
  for (const side of [-1, 1]) {
    const x = .13 * side;
    if (belt) {
      line([[x, .981, .094], [x * .66, .986, .116], [0, .987, .122]], .006, "#43556a");
      continue;
    }
    // Piping, reflective tabs and the opening of each flask holder.
    line([[x, 1.42, .116], [x, 1.39, .142], [x, 1.244, .15]], .016, color);
    box(x, 1.355, .155, .023, .004, .003, "#d5e0dc");
    body(x, 1.05, .131, .056, .155, .051, color);
    line([[x - .046, 1.19, .145], [x, 1.18, .18], [x + .046, 1.19, .145]], .006, "#24354a");
    line([[x * 1.33, 1.02, .112], [x * 1.25, 1.13, .169]], .005, "#ef8739");
    box(x * 1.25, 1.11, .174, .006, .018, .003, "#ff9f45");
  }
  if (!belt) {
    for (const y of [1.31, 1.085]) {
      box(0, y, .122, .12, .009, .004, "#2a394d");
      box(0, y, .126, .024, .015, .009, "#111b27");
      box(.012, y, .134, .004, .007, .002, "#ff9a43");
    }
  }
}

// Pin labels sit in two columns. The ends of their leader lines remain true
// drop targets as the model rotates.
function placeLabels(pins, lines, project, points, yaw) {
  const columns = [[], []];
  for (const [index, pin] of pins.entries()) {
    const point = points[pin.dataset.zone];
    const [x,y] = project(point);
    const side = pin.dataset.zone.startsWith("side");
    pin.hidden = side ? Math.sign(point[0])*Math.sin(yaw) > .25 : Math.sign(point[2])*Math.cos(yaw) < -.05;
    const line = lines[index];
    line.parentNode.style.display = pin.hidden ? "none" : "";
    if (pin.hidden) continue;
    pin.dataset.x = x;
    pin.dataset.y = y;
    line.setAttribute("x1", x * 100);
    line.setAttribute("y1", y * 100);
    for (const dot of line.parentNode.querySelectorAll("circle")) {
      dot.setAttribute("cx", x * 100);
      dot.setAttribute("cy", y * 100);
    }
    columns[x < .5 ? 0 : 1].push({pin, line, y});
  }
  for (const [side, column] of columns.entries()) {
    column.sort((a,b) => a.y - b.y);
    for (const [index, {pin, line}] of column.entries()) {
      const top = 100 * (index + .5) / column.length;
      pin.style.left = side ? "auto" : "2%";
      pin.style.right = side ? "2%" : "auto";
      pin.style.top = top + "%";
      line.setAttribute("x2", side ? 87 : 13);
      line.setAttribute("y2", top);
    }
  }
}

function mountChoices(root, pack, model, items, ui, commit, notice) {
  const details = root.querySelector(".av-store-detail");
  const pins = root.querySelectorAll(".av-storage-turn [data-zone]");
  const transfer = root.querySelector("[data-transfer]");
  let source = selectedItem(items, ui.stow);
  let choices = storageChoices(source, model);
  let destination;
  let drawThumbnail;
  function showOverflow() {
    const zones = details.querySelector(".av-zones");
    if (zones) zones.toggleAttribute("data-more", zones.scrollTop + zones.clientHeight < zones.scrollHeight - 1);
  }
  root.addEventListener("scroll", showOverflow, true);
  function highlight(choice) {
    destination = choice;
    for (const button of root.querySelectorAll("[data-zone]")) {
      button.setAttribute("aria-pressed", String(button.dataset.zone === choice?.zone.slot));
    }
    if (transfer) {
      transfer.textContent = transferLabel(choice, choices, pack.busyS);
      transfer.disabled = !choice || !!pack.busyS;
    }
    if (!choice) return;
    const zones = details.querySelector(".av-zones");
    if (zones.scrollHeight > zones.clientHeight)
      zones.querySelector("[aria-pressed=true]").scrollIntoView({ block: "nearest" });
    // Reveal a destination on the other side without committing the move.
    const pin = [...pins].find(p => p.dataset.zone === choice.zone.slot);
    if (pin?.hidden) root.querySelector(".av-face button[aria-pressed=false]")?.click();
  }
  function updatePins() {
    highlight(null);
    for (const [index, pin] of pins.entries()) {
      const choice = choices[index];
      pin.toggleAttribute("data-current", choice.current);
      pin.setAttribute("aria-disabled", String(!choice.action || !!pack.busyS));
      const action = choice.action ? access(choice.zone) + " · Choisir la destination" +
        (choice.seconds && choice.seconds !== choice.zone.seconds ? " · " + choice.seconds + " s" : "") : choice.reason;
      pin.setAttribute("aria-label", [pin.title, action].filter(Boolean).join(" · "));
    }
  }
  updatePins();
  function select(button) {
    source = selectedItem(items, { id:button.dataset.id, fromSlot:button.dataset.from });
    ui.stow = { id:source.id, fromSlot:source.fromSlot };
    for (const b of root.querySelectorAll("[data-av=stow]")) b.setAttribute("aria-pressed", String(b === button));
    choices = storageChoices(source, model);
    details.innerHTML = storageDetail(pack, items, source, choices);
    showOverflow();
    drawThumbnail?.(details.querySelector("canvas"), source);
    updatePins();
  }
  root.addEventListener("click", e => {
    const button = e.target.closest("button");
    if (!button) return;
    if (button.dataset.av === "stow") return select(button);
    if (button.dataset.av === "pick") {
      // The inventory filters may still exclude the item chosen in the bag.
      ui.query = ui.category = "";
      ui.stow = { id:source.id, fromSlot:source.fromSlot };
      return;
    }
    if (button !== transfer && !button.dataset.zone) return;
    if (pack.busyS) return notice("Action en cours.");
    if (button !== transfer) {
      const choice = choices.find(c => c.zone.slot === button.dataset.zone);
      if (!choice?.action) return notice(choice?.reason || button.title);
      return highlight(choice);
    }
    if (!destination) return;
    const { op, data, message } = destination.action;
    commit(op, data, message);
  });
  return {
    showOverflow,
    showThumbnail(thumbnail) {
      drawThumbnail = thumbnail;
      if (source) thumbnail(details.querySelector("canvas"), source);
    },
  };
}

let storageObserver;
export async function mountStorage(root, pack, ui, commit, notice) {
  const item = pack.items.find(i => i.id === ui.storage);
  const model = pack.storage.find(m => m.id === ui.storage);
  const canvas = root.querySelector(".av-storage-turn > canvas");
  const lines = root.querySelectorAll(".av-storage-turn line");
  const items = cargo(pack);
  const {showThumbnail, showOverflow} = mountChoices(root, pack, model, items, ui, commit, notice);
  storageObserver?.disconnect();
  const [{previewMesh, thumbnail}, {geometry, gearColors}, {renderMesh}] = await Promise.all([
    import("./adventure-avatar.js"), import("./gear-models.js"), import("./gear-render.js"),
  ]);
  if (!root.isConnected) return;
  showThumbnail(thumbnail);
  let mesh = previewMesh(null, [item]);
  const tools = geometry(mesh);
  const { body, line } = tools;
  if (item.kind === "bag") packTrim(tools, item, gearColors(item.id).color);
  const pins = [...root.querySelectorAll(".av-storage-turn [data-zone]")];
  let points = anchors(item);
  for (const pin of pins) {
    const slot = pin.dataset.zone;
    const [x,y,z] = points[slot];
    const held = items.find(i => i.qty && i.slot === slot);
    if (slot === "hose") {
      line([[-.092, .995+item.capacityMl/158000+.32, -.18], [-.137, 1.482, -.052], [-.112, 1.411, .152], [-.09,1.323,.172]], .008, held ? "#5bd9ee" : "#7092a5");
    } else if (slot === "pocket" || slot === "flaskright") {
      if (held) fitFlask(mesh, previewMesh(null, [held]), points[slot]);
    } else if (!["bag","strap","rear","sideleft","sideright"].includes(slot)) {
      const w = slot === "waist" ? .094 : .059;
      body(x,y-.046,z,w,.085,.023,held ? "#22766f" : "#274559");
      line([[x-w,y+.025,z*1.1],[x+w,y+.025,z*1.1]],.004,"#ebb574");
    }
  }
  const belt = item.capacityMl === 2000;
  const pitch = belt ? .34 : item.kind === "bag" ? .105 : .17;
  function draw(yaw) {
    ui.yaw = yaw;
    const project = renderMesh(canvas, mesh, yaw, pitch, mesh.lit && !start ? 2 : 1);
    placeLabels(pins, lines, project, points, yaw);
    root.querySelectorAll("[data-angle]").forEach(b=>b.setAttribute("aria-pressed",String((Math.cos(yaw)<0) === !!Number(b.dataset.angle))));
  }
  for (const b of root.querySelectorAll("[data-angle]")) b.onclick = () => draw(Number(b.dataset.angle)*Math.PI);
  let start, frame;
  canvas.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0 || root.hasAttribute("data-dragging")) return;
    canvas.setPointerCapture(e.pointerId);
    start = { x:e.clientX, angle:ui.yaw, pointer:e.pointerId };
  };
  canvas.onpointermove = e => {
    if (start?.pointer !== e.pointerId) return;
    const angle = start.angle+(e.clientX-start.x)*.02;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(()=>draw(angle));
  };
  canvas.onlostpointercapture = e => {
    if (start?.pointer !== e.pointerId) return;
    cancelAnimationFrame(frame);
    start = null;
    draw(ui.yaw);
  };
  canvas.onkeydown = e => {
    if (!["ArrowLeft","ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    draw(ui.yaw + (e.key==="ArrowLeft" ? -1 : 1)*Math.PI/8);
  };
  storageObserver = new ResizeObserver((_, observer) => {
    if (!root.isConnected) return observer.disconnect();
    showOverflow();
    const rect = canvas.getBoundingClientRect();
    const height = Math.round(canvas.width * rect.height / rect.width);
    if (height > 0 && Number.isFinite(height) && height !== canvas.height) {
      canvas.height = height;
      draw(ui.yaw || 0);
    }
  });
  storageObserver.observe(canvas);
  storageObserver.observe(root.querySelector(".av-store-detail"));
  draw(ui.yaw ?? (item.kind === "bag" ? (belt ? .32 : .49) : 0));
  const { loadStudio, studioMesh } = await import("./gear-studio.js");
  const studio = await loadStudio(item.kind);
  if (!studio || !canvas.isConnected) return;
  const closeUp = studioMesh(studio, null, [item, ...items]);
  if (!closeUp) return;
  mesh = closeUp;
  points = studioAnchors(item);
  canvas.dataset.studio = "ready";
  draw(ui.yaw);
}
