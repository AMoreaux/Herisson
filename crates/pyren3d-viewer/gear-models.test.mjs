import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import catalogue from "./donnees/catalogue-equipements.v1.json" with { type: "json" };
import { avatarFaces, fittingItem, npcLook, previewMesh, roomLook, thumbnail, visitorMesh } from "./adventure-avatar.js";
import { renderBook } from "./adventure-carnet.js";
import { gearColors, gripMesh } from "./gear-models.js";
import { renderMesh } from "./gear-render.js";
import { decodeStudio, studioAsset, studioMesh } from "./gear-studio.js";

// Mirror Product::summary, including articles absent from this particular hut.
const layers = { base: "top", intermediaire: "middle", isolante: "middle", externe: "jacket" };
const equipment = { sac: "bag", chaussures: "shoes", crampons: "crampons", piolet: "axe", batons: "poles" };
const items = [...catalogue.articles, ...catalogue.x_jeu].map((p) => ({
  id: p.id,
  name: p.produit,
  massG: p.masse_g,
  price: 10,
  zoom: p.zoom,
  capacityMl: p.capacite_ml ?? p.hydratation?.volume_ml ?? (p.alpinisme?.volume_l ?? 0) * 1000,
  kind:
    p.kind ??
    (p.alimentation
      ? "food"
      : p.hydratation
        ? "bottle"
        : p.vetement
          ? layers[p.vetement.couche]
          : equipment[p.alpinisme.type]),
}));

function surface(width, height) {
  const ctx = {
    createImageData: () => ({ data: new Uint8ClampedArray(width * height * 4) }),
    putImageData: ({ data }) => {
      ctx.pixels = data;
    },
    createRadialGradient: () => ({ addColorStop() {} }),
    clearRect() {},
    save() {},
    restore() {},
    translate() {},
    scale() {},
    fillRect() {},
  };
  return { width, height, getContext: () => ctx };
}

test("les équipements déposés gardent la teinte du traileur", () => {
  // Reference sRGB values from the trail wardrobe, before scene lighting.
  for (const [id, expected] of Object.entries({
    "chaussures-sentier": "#19868f", "chaussures-roche": "#52997e",
    "kiprun-run-100-vent-h": "#e84129",
    "salomon-s-lab-pulsar-4": "#c25168", "salomon-speedcross-6": "#4779bb",
    "kiprun-run-900-pluie-h": "#c25168", "kiprun-run-rain-900-f": "#526389",
    "arcteryx-beta-sl-jacket-homme": "#e74327", "salomon-adv-skin-5": "#234671",
  })) {
    assert.equal(gearColors(id).color,expected,id);
  }
});

test("les vignettes du catalogue sont distinctes et chaque modèle possède une géométrie valide", () => {
  const renders = new Map();
  const canvas = surface(160, 160);
  for (const item of items) {
    const mesh = previewMesh(null, [item]);
    assert.ok(mesh.length, item.id);
    for (const [a, b, c, color] of mesh) {
      assert.ok([...a, ...b, ...c].every(Number.isFinite), item.id);
      assert.match(color, /^#[a-f0-9]{6}$/i, item.id);
    }
    thumbnail(canvas, item);
    const pixels = canvas.getContext("2d").pixels;
    assert.ok(pixels.filter((a, i) => i % 4 === 3 && a).length > 100, item.id);
    const image = Buffer.from(pixels).toString("base64");
    assert.ok(!renders.has(image), item.id + " identique à " + renders.get(image));
    renders.set(image, item.id);
  }
  assert.equal(renders.size, items.length);
});

test("chaque article possède une vue Blender distincte dans le bon fichier", async () => {
  const renders = new Map(), studios = new Map();
  const canvas = surface(144, 144);
  for (const item of items) {
    const file = studioAsset(item.kind);
    if (!studios.has(file)) {
      const bytes = new Uint8Array(await readFile(new URL(file, import.meta.url))).buffer;
      assert.throws(() => decodeStudio(bytes.slice(0, -1)));
      studios.set(file, decodeStudio(bytes));
    }
    const model = studioMesh(studios.get(file), null, [item]);
    assert.ok(model?.indices.length, item.id);
    assert.ok(model.indices.every(i => 3*i < model.positions.length), item.id);
    for (const data of [model.positions, model.normals, model.paint, model.ao])
      assert.ok(data.every(Number.isFinite), item.id);
    renderMesh(canvas, model, ...model.angle);
    const pixels = canvas.getContext("2d").pixels;
    assert.ok(pixels.filter((a, i) => i % 4 === 3 && a).length > 100, item.id);
    const image = Buffer.from(pixels).toString("base64");
    assert.ok(!renders.has(image), item.id + " identique à " + renders.get(image));
    renders.set(image, item.id);
  }
  for (const [file, studio] of studios) {
    if (!studio.recipes) continue;
    const ids = items.filter(i => studioAsset(i.kind) === file).map(i => i.id);
    assert.deepEqual(Object.keys(studio.recipes).sort(), ids.sort(), file);
    assert.equal(studioMesh(studio, null, [{ id:"absent" }]), null);
  }
});

test("les reliefs, les reflets et le cadrage restent cohérents pendant la rotation", async () => {
  const canvas = surface(340, 340);
  for (const [id, finish] of [["chaussures-sentier",4], ["montre-gps",2], ["salomon-soft-flask-500-42",3]]) {
    const item = items.find(row => row.id === id);
    const bytes = await readFile(new URL(studioAsset(item.kind), import.meta.url));
    const mesh = studioMesh(decodeStudio(new Uint8Array(bytes).buffer), null, [item]);
    assert.ok(mesh.finish.includes(finish), id);
    const first = renderMesh(canvas, mesh, ...mesh.angle);
    const pixels = canvas.getContext("2d").pixels;
    const span = (project) => Math.abs(project([.01,0,0])[0] - project([0,0,0])[0]);
    const edge = renderMesh(canvas, mesh, 0, 0);
    if (item.kind === "shoes") assert.ok(span(edge) <= span(first)/Math.cos(mesh.angle[0]) + 1e-6);
    assert.ok(mesh.lit.every(Number.isFinite));
    assert.notDeepEqual(canvas.getContext("2d").pixels, pixels);
    renderMesh(canvas, mesh, ...mesh.angle);
    assert.deepEqual(canvas.getContext("2d").pixels, pixels);
    mesh.roll = Math.PI/2;
    const rotated = renderMesh(canvas, mesh, 0, 0);
    assert.ok(rotated([0,.01,0])[0] > rotated([0,0,0])[0]);
  }
});

test("la boutique, ses variantes et le sac associent chaque vignette au bon identifiant", () => {
  const stock = items.map(i => ({ ...i, qty: 1, reserve: 1, available: true, slot: "bag" }));
  const state = { here: { guarded: true }, pack: { shop: stock, items: stock, handsFree: 2 } };
  const ids = html => [...html.matchAll(/data-product="([^"]+)"/g)].map(m => m[1]);
  for (const section of ["pack", "reserve"]) {
    assert.deepEqual(ids(renderBook("pack", state, { section })).sort(), items.map(i => i.id).sort());
  }
  const visible = new Set(ids(renderBook("shop", state)));
  for (const { id } of items) {
    if (visible.has(id)) continue;
    const variant = renderBook("shop", state, { selected: id });
    assert.ok(ids(variant).includes(id), id);
    assert.ok(variant.includes('data-item="' + id + '"'), id);
  }
});

test("un lacet devant la tige reste visible quel que soit l’ordre des triangles", () => {
  const upper = [[-1, -1, 0], [1, -1, 0], [0, 1, 0], "#0000ff"];
  const lace = [[-0.8, 0, 0.01], [0.8, 0, 0.01], [0, 0.1, 0.01], "#ff0000"];
  const canvas = surface(100, 100);
  for (const triangles of [
    [upper, lace],
    [lace, upper],
  ]) {
    renderMesh(canvas, triangles, 0, 0);
    const pixels = canvas.getContext("2d").pixels;
    assert.ok(pixels[(48 * 100 + 50) * 4] > 100);
    assert.ok(pixels[(52 * 100 + 50) * 4 + 2] > 100);
  }
});

test("la fiche d’escalade distingue l’équipement du sac, du coffre et les incompatibilités", () => {
  const item = { ...items.find(i => i.id === "casque-escalade"), qty: 1, slot: "bag" };
  const state = { pack: { items: [item], handsFree: 2, climbing: [
    { technique: "steepIce", requires: ["helmet"], missing: ["harness"], equip: ["helmet"], incompatible: ["axe"], ready: false },
    { technique: "rappel", requires: ["descender"], missing: [], equip: [], incompatible: [], ready: true },
  ] } };
  const html = renderBook("pack", state, { section: "pack", selected: item.id, category: "gear" });
  assert.match(html, /Glace raide/);
  assert.match(html, /À emporter · baudrier/);
  assert.match(html, /À équiper · casque/);
  assert.match(html, /Modèle incompatible · piolet/);
  assert.doesNotMatch(html, /Kit de base complet/);
});

test("chaque référence conserve son modèle et ses couleurs dans la main", () => {
  const unique = new Map();
  for (const { id, kind, capacityMl } of items) {
    const mesh = gripMesh(id, kind, capacityMl);
    assert.equal(gripMesh(id, kind, capacityMl), mesh);
    assert.ok(mesh instanceof Float32Array && mesh.length && mesh.length % 10 === 0, id);
    const colors = new Set();
    for (let i = 0; i < mesh.length; i += 10) {
      for (let j = 0; j < 9; j++) assert.ok(Math.abs(mesh[i+j]) < .85, id);
      const color = mesh[i+9];
      assert.ok(Number.isInteger(color) && color >= 0 && color <= 0xffffff, id);
      colors.add(color);
    }
    const preview = new Set(previewMesh(null, [{ id, kind, capacityMl }]).map(f => parseInt(f[3].slice(1),16)));
    if (["food", "battery", "care", "bottle"].includes(kind)) assert.deepEqual(colors, preview, id);
    const key = Buffer.from(mesh.buffer, 0, mesh.byteLength).toString("base64");
    assert.ok(!unique.has(key), id + " identique à " + unique.get(key));
    unique.set(key,id);
  }
});

test("une barre est horizontale, les gels sont verticaux et la compote a un bouchon", () => {
  function dimensions(id) {
    const mesh = gripMesh(id, "food", 0);
    const size = [0,1].map(axis => {
      const values = mesh.filter((_,i) => i % 10 !== 9 && (i % 10) % 3 === axis);
      return Math.max(...values) - Math.min(...values);
    });
    return size;
  }
  const [barW,barH] = dimensions("clif-bar-chocolate-chip");
  const [gelW,gelH] = dimensions("maurten-gel-100");
  const [pouchW,pouchH] = dimensions("baouw-puree-energetique-mangue-passion-gingembre");
  assert.ok(barW > 2 * barH && gelH > 1.8 * gelW);
  assert.ok(pouchH > gelH && pouchW > gelW);
});

test("les pièces Blender du catalogue et du coureur ont la même géométrie", async () => {
  const { readFile } = await import("node:fs/promises");
  const { parts } = await import("./gear-parts.js");
  for (const [key, data] of Object.entries(parts)) {
    const bytes = Buffer.from(data, "base64");
    const count = bytes.readUInt16LE();
    const start = 2 + count * 6;
    assert.ok(count > 0 && start < bytes.length && (bytes.length - start) % 10 === 0, key);
    for (let i = start; i < bytes.length; i += 10) {
      for (const j of [0, 2, 4]) assert.ok(bytes.readUInt16LE(i + j) < count, key);
      assert.ok(bytes[i + 9] <= 3, key);
    }
    // GPS is a catalogue/handheld object, never a fixed attachment.
    if (key !== "gps")
      assert.deepEqual(bytes, await readFile(new URL(`./src/blender/${key}.mesh`, import.meta.url)), key);
  }
});


test("la fiche d’un article offre une illustration fixe et un essayage sans rotation", () => {
  const item = { id:"kiprun-flasque-running-500", slot:"flaskright", slots:["pocket","hand"],
    name:"Flasque", kind:"bottle", qty:1, reserve:1, available:true, price:10 };
  const state = { here:{ guarded:true }, pack:{ items:[item], shop:[item], handsFree:2 } };
  for (const section of ["pack","reserve","shop"]) {
    const html = renderBook(section === "shop" ? "shop" : "pack", state, { section, selected:item.id });
    const stage = html.match(/<div class="av-stage">(.*?)<\/div>/s)?.[1];
    assert.match(stage, /<canvas [^>]*role="img" aria-label="Flasque"/);
    assert.match(stage, /data-av="zoom-item" aria-label="Agrandir l’image" aria-expanded="false"/);
    assert.match(stage, /data-av="try"/);
    assert.doesNotMatch(stage, /av-reset-item|3D|[Tt]ourner|tabindex/);
  }
  assert.equal(fittingItem(item).slot, "flaskright");
});

test("les portraits du refuge utilisent uniquement le maillage de l’apparence publique", t => {
  const calls = [];
  const original = globalThis.wasmBindings;
  t.after(() => { globalThis.wasmBindings = original; });
  globalThis.wasmBindings = {
    adventurePortrait(...args) {
      calls.push(args);
      return [
        new Float32Array([-1,-1,0, 1,-1,0, 0,1,0]),
        new Uint32Array([0,1,2]),
        new Uint32Array([0xff0000,0xff0000,0xff0000]),
      ];
    },
  };
  const canvas = surface(68, 96);
  const visitor = npcLook([0,1,0,1,0,2,1], "kiprun-run-900-pluie-h");
  const mesh = visitorMesh(visitor);
  assert.equal(visitor.models.length,14);
  assert.equal(visitor.top,"veste");
  assert.deepEqual(calls, [["", JSON.stringify(visitor), "", "", "body"]]);
  renderMesh(canvas, mesh, .18, .2);
  const pixels = canvas.getContext("2d").pixels;
  assert.ok(pixels.some((n,i) => n > 100 && i % 4 === 0));
  renderMesh(canvas, avatarFaces(mesh), .18, .2);
  assert.deepEqual(canvas.getContext("2d").pixels, pixels);
});

test("l’aperçu simplifié conserve la poche droite, la main et la couche du visiteur", t => {
  const original = globalThis.wasmBindings;
  t.after(() => { globalThis.wasmBindings = original; });
  globalThis.wasmBindings = { adventurePortrait: () => undefined };
  const look = npcLook([1,0,3,2,0,1,0], "quechua-mh100-zip-h");
  look.models[5] = "salomon-soft-flask-500-42";
  look.models[7] = look.models[10] = "petzl-ride-45";
  const { avatar, items } = roomLook(look);
  assert.deepEqual(items.map(i => [i.kind,i.slot,i.side]), [
    ["middle","worn",undefined], ["bottle","flaskright",undefined], ["axe","hand","right"],
  ]);
  assert.equal(visitorMesh(look).length,previewMesh(avatar,items).length);
  const bottle = previewMesh(avatar,[items[1]]).slice(previewMesh(avatar).length);
  assert.ok(bottle.length && bottle.every(([p]) => p[0] < 0));
  const { items: empty } = roomLook(npcLook([0,1,0,1,0,2,1], ""));
  assert.deepEqual(empty, []);
});
