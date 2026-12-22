// Run with: node --test crates/pyren3d-viewer/catalogue.test.mjs
// No network: the shipped catalogue and its id registry are read from donnees/.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { verify } from "../../tools/catalogue-verifier.mjs";

const DIR = fileURLToPath(new URL("./donnees/", import.meta.url));
const catalogue = JSON.parse(readFileSync(`${DIR}catalogue-equipements.v1.json`, "utf8"));
const idsList = readFileSync(`${DIR}catalogue-equipements.ids.txt`, "utf8")
  .split("\n").map((l) => l.trim()).filter((l) => l.length > 0);

const clone = () => JSON.parse(JSON.stringify(catalogue));

test("the shipped catalogue passes the verifier", () => {
  assert.deepEqual(verify(catalogue, idsList), []);
});

test("a duplicate id fails", () => {
  const c = clone();
  c.articles.push({ ...c.articles[0] });
  assert.ok(verify(c, idsList).some((e) => e.includes("déjà présent")));
});

test("a missing (disappeared) id fails", () => {
  const c = clone();
  c.articles = c.articles.filter((a) => a.id !== "petzl-ride-45");
  assert.ok(verify(c, idsList).some((e) => e.includes("petzl-ride-45") && e.includes("absent")));
});

test("a verifie entry without source fails", () => {
  const c = clone();
  delete c.articles[0].source;
  assert.ok(verify(c, idsList).some((e) => e.includes("source") && e.includes("verifie")));
  const c2 = clone();
  c2.articles[0].verification.le = undefined;
  delete c2.articles[0].verification.le;
  assert.ok(verify(c2, idsList).some((e) => e.includes("verification.le")));
});

test("a clo number without clo_origine fails", () => {
  const c = clone();
  const v = c.articles.find((a) => a.categorie === "vetement");
  v.vetement.clo = 0.32;
  assert.ok(verify(c, idsList).some((e) => e.includes("clo_origine")));
  v.vetement.clo_origine = "mesure personnelle";
  assert.deepEqual(verify(c, idsList), []);
});

test("a bad categorie fails", () => {
  const c = clone();
  c.articles[0].categorie = "nourriture";
  assert.ok(verify(c, idsList).some((e) => e.includes("categorie")));
});

test("all categories have their expected entries", () => {
  const per = { alimentation: 0, hydratation: 0, vetement: 0, alpinisme: 0 };
  for (const a of catalogue.articles) per[a.categorie] += 1;
  assert.deepEqual(per, { alimentation: 18, hydratation: 11, vetement: 18, alpinisme: 22 });
  assert.deepEqual(idsList.length, catalogue.articles.length);
});

test("game profiles reject ID collisions, wrong spare types and invalid beam hours", () => {
  for (const patch of [
    {id:catalogue.articles[0].id}, {spare:"corde-30"}, {hours:[12,5,1]}, {hours:[0,0,0]},
    {masse_g:-1}, {volume_ml:0.1}, {kind:"other"}, {id:"batterie-endurance"},
  ]) {
    const data = clone();
    Object.assign(data.x_jeu.find(a=>a.kind==="lamp"),patch);
    assert.ok(verify(data,idsList).some(e=>e.includes("x_jeu")),JSON.stringify(patch));
  }
});

test("bivouac profiles require Adventure, positive packed volume and a valid specification", () => {
  for (const change of [{aventure:false}, {volume_ml:0}, {glucides_g:5}, {hours:[2,3,4]}, {bivouac:null},
    {bivouac:{type:"tente",montage_min:-1}}, {bivouac:{type:"inconnu"}}]) {
    const data = clone();
    const tent = data.x_jeu.find(a=>a.id==="tente-trek");
    assert.ok(tent);
    Object.assign(tent,change);
    assert.ok(verify(data,idsList).some(e=>e.includes("bivouac")));
  }
});

test("les rations de bivouac exigent une durée et des glucides positifs", () => {
  for (const change of [{cuisson_min:0}, {glucides_g:-1}, {cuisson_min:256}, {glucides_g:1.5}]) {
    const data = structuredClone(catalogue);
    Object.assign(data.x_jeu.find(a=>a.id==="ration-soupe").bivouac, change);
    assert.ok(verify(data,idsList).some(e=>e.includes("bivouac")));
  }
});

test("les équipements techniques restent propres à Aventure et les longueurs sont contrôlées", () => {
  for (const [id, patch] of [
    ["casque-escalade", { aventure: false }],
    ["longe-ferrata", { volume_ml: 0 }],
    ["corde-escalade-40", { longueur_m: 0 }],
    ["corde-escalade-60", { longueur_m: 256 }],
    ["corde-club", { longueur_m: 60 }],
    ["baudrier", { longueur_m: 40 }],
  ]) {
    const data = clone();
    Object.assign(data.x_jeu.find(a => a.id === id), patch);
    assert.ok(verify(data, idsList).some(e => /escalade|longueur de corde/.test(e)), id);
  }
});
