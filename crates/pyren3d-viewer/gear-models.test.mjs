import test from "node:test";
import assert from "node:assert/strict";
import catalogue from "./donnees/catalogue-equipements.v1.json" with { type: "json" };
import { previewMesh, thumbnail } from "./adventure-avatar.js";
import { renderBook } from "./adventure-carnet.js";
import { renderMesh } from "./gear-render.js";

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
