import test from "node:test";
import assert from "node:assert/strict";
import { catalogue, addItem, changeQuantity, packDraft, totals, packContents } from "./course-pack.js";

const food = { nom:"Gel 100", quantite:1, masse_g_par_portion:40, glucides_g_par_portion:25,
  reference:{ id:"maurten-gel-100" } };
const water = { nom:"Flasque", quantite:1, contenance_l:0.5, masse_vide_g:40, plein_au_depart:true };
const gear = { nom:"Irvis", emporte:true, masse_kg:0.74, usages:{ pente_raide:true }, reference:{id:"petzl-irvis-leverlock-fil"} };
const catalog = [
  { id:food.reference.id, food },
  { id:"petzl-leopard-flexlock", gear:["crampons",{...gear,nom:"Léopard",masse_kg:0.33,usages:{pente_raide:false}}] },
  { id:gear.reference.id, gear:["crampons",gear] },
  { id:"kiprun-trail-carbone-110", decathlon:true, gear:["batons",{nom:"Kiprun 110",masse_kg:0.29}] },
  { id:"salomon-soft-flask-500-42", water },
];
const empty = () => ({ bag:{contenants:[],articles:[],vetements:[]},gear:{},catalog,version:4 });
test("catalogue searches words, aliases and brands within the available solo products", () => {
  const match = filter => catalogue(catalog,filter).map(p=>p.id);
  assert.deepEqual(match({query:"LEOPARD   péTZL"}),["petzl-leopard-flexlock"]);
  assert.deepEqual(match({query:"alu crampon"}),["petzl-leopard-flexlock"]);
  assert.deepEqual(match({query:"crampons acier"}),[gear.reference.id]);
  assert.deepEqual(match({group:"gear",brand:"decathlon"}),["kiprun-trail-carbone-110"]);
  assert.deepEqual(match({group:"gear",type:"crampons",sort:"heavy"}),[gear.reference.id,"petzl-leopard-flexlock"]);
  assert.deepEqual(match({group:"food",query:"Petzl"}),[]);
  assert.deepEqual(match({group:"gear",query:"pente raide"}),[gear.reference.id]);
  assert.deepEqual(match({group:"water",query:"500"}),["salomon-soft-flask-500-42"]);
});
test("no kit required, edits stay in the draft and preserve empty containers and worn layers", () => {
  const inv = empty(), d = packDraft(inv);
  assert.equal(addItem(d,"food",food),true);
  assert.equal(addItem(d,"water",water),true);
  assert.equal(addItem(d,"layer",{nom:"Veste", masse_g:130, portee_au_depart:true}),true);
  assert.equal(changeQuantity(d,"water",0,2),true);
  assert.equal(changeQuantity(d,"food",0,6),true);
  d.bag.contenants[0].plein_au_depart=false;
  assert.deepEqual(totals(d),{kg:0.45,litres:0,capacity:1,carbs:150,portions:6});
  assert.deepEqual(inv,empty());
  assert.equal(food.quantite,1);
  assert.equal(water.plein_au_depart,true);
  assert.equal(d.version,4);
});
test("a replacement affects one slot, not the runner’s height or the saved kit", () => {
  const inv=empty();
  inv.gear.batons={nom:"Perso",emporte:true,masse_kg:0.4,taille_cm:175};
  const d=packDraft(inv);
  addItem(d,"gear",{nom:"Bâtons",masse_kg:0.3,emporte:true},"batons");
  addItem(d,"gear",gear,"crampons");
  assert.equal(d.gear.batons.taille_cm,175);
  assert.equal(inv.gear.batons.nom,"Perso");
  assert.equal(totals(d).kg,1.04);
  assert.equal(addItem(d,"gear",gear,"inconnu"),false);
});
test("manual quantities, duplicate references and limits are respected", () => {
  const d=empty();
  d.bag.articles=[{...food,nom:"Gel <perso>",modifie:true},{...food}];
  for (const n of [100,1.5,-1,NaN]) assert.equal(changeQuantity(d,"food",0,n),false);
  assert.equal(changeQuantity(d,"food",1,99),true);
  assert.equal(d.bag.articles[0].quantite,1);
  const html=packContents(d,"food");
  assert.match(html,/Gel &lt;perso&gt;/);
  assert.match(html,/Gel 100/);
  assert.equal(changeQuantity(d,"food",1,0),true);
  assert.equal(d.bag.articles.length,1);
  assert.equal(d.bag.articles[0].modifie,true);
  d.bag.contenants=Array.from({length:10},()=>({...water}));
  assert.equal(changeQuantity(d,"water",0,10),false);
  assert.equal(addItem(d,"water",water),false);
});

test("initial selection puts trail equipment first and preserves source order for future sorts", () => {
  const d = empty();
  const order = d.catalog.map(e => e.id);
  const items = catalogue(d.catalog);
  assert.equal(items[0].type, "batons");
  assert.equal(items.at(-1).group, "food");
  assert.deepEqual(catalogue(d.catalog, {brand:"Petzl",sort:"light"}).map(r=>r.type),["crampons","crampons"]);
  assert.deepEqual(catalogue(d.catalog, {group:"food",type:"gel",brand:"Maurten"}).map(r=>r.id), [food.reference.id]);
  assert.deepEqual(d.catalog.map(e => e.id),order);
  assert.deepEqual(catalogue(d.catalog, {query:"article introuvable"}),[]);
});

test("the departure mass uses whole grams per piece of gear and includes only filled water", () => {
  const d = empty();
  addItem(d,"gear",{ masse_kg:0.3745 },"batons");
  addItem(d,"gear",{ masse_kg:0.7455 },"crampons");
  addItem(d,"water",{...water, quantite:2, plein_au_depart:false});
  assert.equal(totals(d).kg,1.201);
  d.bag.contenants[0].plein_au_depart = true;
  assert.equal(totals(d).kg,2.201);
  assert.equal(totals(d).capacity,1);
});
