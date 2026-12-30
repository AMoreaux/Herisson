import test from "node:test";
import assert from "node:assert/strict";
import { portraitOutfit } from "./runner-portrait.js";
import { characterGear } from "./adventure-character.js";
import { fittingLayers, grips } from "./runner-equipment.js";
import { garmentLayer, garmentSheets } from "./runner-textiles.js";

const item = (kind,id,slot="worn") => ({kind,id,slot,qty:1});
const coat = item("jacket","kiprun-run-100-vent-h");
const mid = item("middle","patagonia-r1-air-crew-homme");
const tee = item("top","kiprun-run-100-t-shirt-h");
const long = item("top","icebreaker-merino-200-oasis-ls-crew-homme-m");

test("la tenue illustrée suit les couches portées, quel que soit leur ordre", () => {
  for (const female of [true,false]) {
    const look = (...items) => portraitOutfit({female},items);
    assert.equal(look().female,female);
    assert.deepEqual([...look({...coat,qty:0},{...tee,slot:"bag"}).sheets],["base"]);
    assert.equal(look(tee).long,false);
    assert.equal(look(long).long,true);
    const layer = item => garmentLayer(item.id, female);
    assert.deepEqual(look(tee,mid).layers,[layer(mid)]);
    assert.equal(look(tee,mid,coat).shell,true);
    assert.deepEqual(look(coat,mid,long).layers,[layer(coat)]);
    assert.deepEqual(look(tee,{...coat,slot:"reserve"}).layers,[layer(tee)]);
    assert.deepEqual([...look(coat,mid,long).sheets],["base", layer(coat).sheet]);
  }
});

test("le short, les chaussures et les crampons changent indépendamment", () => {
  const boots = item("shoes","bottes-alpines");
  const spikes = item("crampons","simond-makalu-12-auto");
  const shorts = item("shorts","short-double");
  const look = (...items) => portraitOutfit({},items);
  const lower = garmentLayer(shorts.id, false);
  const pair = garmentLayer(boots.id, false);
  assert.deepEqual(look(shorts).layers,[lower]);
  assert.deepEqual(look(boots).layers,[pair]);
  assert.deepEqual(look(boots,shorts,mid).layers,[lower,garmentLayer(mid.id, false),pair]);
  assert.deepEqual(look(boots,spikes).layers,[pair]);
  assert.ok(!look(boots,{...spikes,slot:"strap"}).sheets.has("alpine"));
  assert.ok(look(boots,spikes).sheets.has("alpine"));
});

test("les découpes des deux silhouettes sont distinctes et alignées", () => {
  const seen = new Set();
  for (const [kind,[,,ids]] of Object.entries(garmentSheets)) {
    for (const id of ids) {
      for (const female of [true,false]) {
        const {sheet, sx, sy, x, y, w, h} = garmentLayer(id, female);
        const tile = [sheet, sx, sy].join("/");
        assert.equal(sheet,kind + (female ? "-f" : "-m"));
        assert.ok(!seen.has(tile),tile);
        seen.add(tile);
        assert.ok(x>=0 && y>=0 && x+w<=512 && y+h<=1536);
      }
    }
  }
  assert.ok(seen.size>=52);
  assert.equal(garmentLayer("unknown", false), null);
});

test("le sac détermine les bretelles et les flasques restent dans leur poche", () => {
  const bottle = item("bottle","salomon-soft-flask-500-42","flaskright");
  const look = (id,...items) => portraitOutfit({},[item("bag",id),...items]);
  assert.equal(look("ceinture-trail-2").carrier,"belt");
  assert.equal(look("sac-rando-20").carrier,"pack");
  const vest = look("salomon-adv-skin-5",bottle);
  assert.equal(vest.carrier,"vest");
  assert.deepEqual(vest.flasks,[false,true]);
  assert.ok(vest.sheets.has("gear"));
  const held = look("salomon-adv-skin-5",{...bottle,slot:"hand"});
  assert.ok(held.sheets.has("gear"));
  assert.deepEqual(held.flasks,[false,false]);
  assert.equal(held.hands.left.id,bottle.id);
  assert.ok(look("salomon-adv-skin-12",item("gps","gps-randonnee")).sheets.has("tools"));
});

const axe = item("axe","petzl-ride-45","hand");
const poles = item("poles","kiprun-trail-carbone-120","hand");
const rope = item("rope","corde-30","hand");
const bar = item("food","clif-bar-chocolate-chip","hand");
const sack = item("bag","sac-alpinisme-35");

test("la prise suit chaque main, y compris les anciennes sauvegardes", () => {
  assert.deepEqual(grips([axe,bar]), { right:axe, left:bar });
  assert.deepEqual(grips([poles]), { left:poles, right:poles });
  assert.deepEqual(grips([rope]), { left:rope, right:rope });
  assert.deepEqual(grips([rope,axe]), { left:rope, right:axe });
  const held = { ...bar, side:"right", qty:3, portions:[{slot:"hand",qty:1},{slot:"bag",qty:2}] };
  assert.deepEqual(grips([held]), { right:held });
  const pair = { ...held, portions:[{slot:"hand",qty:2},{slot:"bag",qty:1}] };
  assert.deepEqual(grips([pair]), { right:pair, left:pair });
  const key = row => characterGear({items:[row]});
  assert.notEqual(key(held),key(pair));
  assert.equal(key(held),key({...held,qty:4}));
  assert.notEqual(key(held),key({...held,side:"left"}));
});

test("l’essayage conserve les autres fixations, le tuyau et les objets de la main libre", () => {
  const anchors = [axe,poles,item("crampons","petzl-vasak-leverlock-fil")].map(i=>({...i,slot:"strap"}));
  const bladder = item("bottle","forclaz-mt500-3l","hose");
  const kit = [sack,bladder,...anchors,bar];
  const before = structuredClone(kit);
  const look = trial => portraitOutfit({female:true},fittingLayers(kit,trial));
  const grip = look(axe);
  assert.deepEqual(Object.keys(grip.straps).sort(), ["crampons","poles"]);
  assert.equal(grip.hands.right.id,axe.id);
  assert.equal(grip.hands.left.id,bar.id);
  assert.equal(grip.hose,bladder);
  const folded = look({...poles,slot:"strap"});
  assert.deepEqual(Object.keys(folded.straps).sort(), ["axe","crampons","poles"]);
  assert.deepEqual(folded.hands, {left:bar});
  const extended = look(poles);
  assert.equal(extended.hands.left.id,poles.id);
  assert.equal(extended.hands.right.id,poles.id);
  assert.equal(extended.straps.poles,undefined);
  assert.equal(look({...bladder,slot:"worn",slots:["hose","reserve"]}).hose.id,bladder.id);
  assert.deepEqual(kit,before);
});

test("les quantités nulles, les compartiments fermés et le coffre ne créent pas de calque", () => {
  const stored = [sack, {...bar,qty:0}, {...axe,slot:"reserve"}, {...poles,slot:"bag"}, {...tee,slot:"rear"}];
  assert.deepEqual(portraitOutfit({},stored),portraitOutfit({},[sack]));
  const bottle = item("bottle","salomon-soft-flask-500-42","pocket");
  assert.equal(portraitOutfit({},fittingLayers([],bottle)).hands.left.id,bottle.id);
  const preview = portraitOutfit({}, fittingLayers([coat,mid,bar],tee));
  assert.deepEqual(preview.layers,[garmentLayer(tee.id,false)]);
  assert.equal(preview.hands.left,bar);
});
