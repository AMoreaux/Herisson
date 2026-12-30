import test from "node:test";
import assert from "node:assert/strict";
import { renderBook, replay } from "./adventure-carnet.js";

const track = {
  start: "a", arrivals: { b: 42 }, points: [[0,0,0],[1000,0,60]], cells: [1],
  distance_m: 100, ascent_m: 5, end_s: 1710000000,
};
const state = {
  p: [0,0], status: { room: "a", watch: true },
  grid: { width: 10, height: 10 }, track: { points: [], cells: [] }, tracks: [track],
  journey: { stamps: [], animals: [{name:"Isard", at: 100}], rewards: { tiers: [] } },
  places: [{id:"a", name:"Refuge", kind:"refuge"}, {id:"b", name:"Col", kind:"col"}],
  history: [{ distanceM: 100, ascentM: 5, earned: 12, elapsedS: 90 }],
};

test("La carte du refuge annonce la sortie et conserve la recherche sans carte 2D", () => {
  const html = renderBook("map", state);
  assert.match(html, /Sortir et voir la carte/);
  assert.match(html, /Rechercher un lieu/);
  assert.doesNotMatch(html, /canvas|Mes explorations/);
});

test("Les sorties récentes passent en tête sans inverser les identifiants de trace", () => {
  const data = {...state, tracks:[track, {...track, distance_m: 300}],
    history:[...state.history, { distanceM: 300, ascentM: 5, earned: 15 }]};
  const html = renderBook("outings", data, {entry:1});
  assert.ok(html.indexOf("300 m") < html.indexOf("100 m"));
  assert.match(html, /data-av="follow" data-id="0"/);
  assert.match(renderBook("outings", data), /data-av="follow" data-id="1"/);
  assert.match(html, /Refuge → Col/);
  assert.match(html, /01:30/);
  assert.equal(html.match(/12 gouttes/g).length, 1);
  assert.match(html, /Sortir et refaire/);
});

test("Le GPS et la proximité de l’une des deux extrémités conditionnent le départ", () => {
  for (const x of [35,65]) assert.match(replay({...state,p:[x,0]},track,"0"), /data-av="follow"/);
  assert.match(replay({...state,p:[36,0]},track,"0"), /35 m/);
  assert.match(replay({...state,status:{}},track,"0"), /GPS/);
  assert.equal(replay(state,{points:[]}, "0"), "");
});

test("Le passeport rassemble les secteurs parcourus et les observations", () => {
  const html = renderBook("passport", state);
  assert.match(html, /Territoire.*1 %/s);
  assert.match(html, /Faune.*1 \/ 7.*Isard/s);
});

test("Le journal conserve les bilans sans trace et ne confond pas deux trajets identiques", () => {
  const data = {...state, tracks:[track, track], history:[...state.history, {distanceM:0, ascentM:0, cause:"Repos"}]};
  const html = renderBook("outings", data);
  assert.match(html, /Repos/);
  assert.equal(html.match(/data-av="entry"/g).length, 4);
  assert.doesNotMatch(html, /data-av="follow"/);
  assert.match(renderBook("outings", data, {entry:2}), /data-av="follow" data-id="1"/);
});

test("Le carnet sépare le personnage, les objectifs et les collections", () => {
  const data = {...state, avatar:{name:"Anne"}, pack:{}, status:{objective:{name:"Aneto",kind:"sommet"}}, journey:{...state.journey,pin:"sommet:1"}};
  const book = renderBook("book",data);
  assert.match(book, /Aneto/);
  assert.match(book, /Objectifs.*Journal.*Collections/s);
  assert.doesNotMatch(book, /data-av="(pack|athlete|shop|passages|passport|rescue)"/);
  assert.match(renderBook("character",data), /Anne.*Compétences.*Mon sac/s);
  assert.match(renderBook("collections",data), /Passeport.*Faune/s);
});

test("Le Journal distingue la sortie, le bilan avec incident et les traces internes", () => {
  const recording = { at: 100, end: "Nuit", meters: 80, up: 20, down: 5, seconds: 62, profile: [[0, 1000], [80, 1020]] };
  const incidents = [{ at: 30, title: "Chute", reason: "Terrain humide", choice: "Soigner", duration: 12 }];
  const data = {
    ...state, recordings: [recording], tracks: [{ ...track, internal: true }, track],
    history: [{ ...state.history[0], incidents }],
  };
  const first = renderBook("outings", data);
  assert.equal(first.match(/data-av="entry"/g).length, 2);
  assert.match(first, /Aucune sortie en cours.*Nuit.*aria-label="Profil"/s);
  assert.doesNotMatch(first, /Terrain humide|data-av="follow"/);
  const report = renderBook("outings", data, { entry: 1 });
  assert.match(report, /data-av="follow" data-id="1"/);
  assert.match(report, /Soigner · 00:12.*Terrain humide/s);
  assert.doesNotMatch(report, /aria-label="Profil"/);
});

test("Les aptitudes en paroi sont distinctes des rangs acquis au réveil", () => {
  const journey = { skills: [], activeS: 0 };
  assert.doesNotMatch(renderBook("athlete", { journey }), /En paroi/);
  journey.mountainSkills = [{ name: "Escalade", detail: "Bras", value: 105, unit: "m", rank: 2, active: 2, next: 350 }];
  const html = renderBook("athlete", { journey });
  assert.match(html, /En paroi et sur glacier.*8 m de marche.*Escalade.*Rang 2 .*350 m/);
  assert.doesNotMatch(html, /Rang actif/);
});

test("La galerie distingue les lieux visités, les exploits, les espèces et les chronos", () => {
  const html = renderBook("collections", {...state, records:{visited:3,total:420,attempts:[{},{}]},
    journey:{...state.journey, achievements:["1 km"],badgeGroups:[["Marche",["1 km","2 km"]]]}});
  assert.match(html,/3 \/ 420 lieux.*1 \/ 2 exploits.*1 \/ 7 espèces.*2 chronos/s);
  assert.doesNotMatch(html,/data-av="rewards"/);
});

test("Les exploits respectent les conditions alternatives et la vérification des gains", () => {
  const data = {journey:{achievements:["1 km"],badgeGroups:[["Marche",["1 km","2 km"]]]},
    pack:{shop:[{id:"sac", name:"Sac <5 L>",requirement:"1 km ou 2 km", verified:true, unlocked:false}]}};
  assert.match(renderBook("feats",data,{completed:false}), /Sac &lt;5 L&gt;.*Verrouillé/s);
  assert.match(renderBook("feats",data,{completed:true}), /À valider en suivi vérifié/);
  data.pack.shop[0].owned = true;
  assert.match(renderBook("feats",data,{completed:true}), /Obtenu/);
});

test("Personnage présente la tenue en 2D et garde le portrait de départ en secours", () => {
  for (const [female, image] of [[false, "sommet"], [true, "cretes"]]) {
    const avatar = { name:'Alex "Trail"', female };
    const html = renderBook("character", { ...state, avatar, pack:{items:[]} });
    assert.match(html, /av-portrait-art" role="img" aria-label="Tenue de Alex &quot;Trail&quot;"/);
    assert.ok(html.includes(`src="assets/athlete-${image}.webp"`));
    assert.match(html, /alt="Portrait de Alex &quot;Trail&quot;"/);
    assert.doesNotMatch(html, /Tenue [23]D|av-portrait-switch|data-av="turn"|<canvas data-model/);
  }
});

test("Le personnage ne présente que les objets portés ou tenus", () => {
  const html = renderBook("character",{...state,avatar:{name:"Anne"},pack:{handsFree:1,items:[
    {id:"hat",name:"Chapeau",kind:"cap",slot:"worn",qty:1},
    {id:"pole",name:"Canne",slot:"hand",side:"left",qty:1},
    {id:"boot",name:"Botte",slot:"worn",qty:0,reserve:1}]}});
  assert.match(html, /av-portrait-art/);
  assert.match(html,/Gauche · Canne/);
  assert.match(html,/Chapeau/);
  assert.doesNotMatch(html,/Botte/);
});

test("Expérience personnelle, progression dans le niveau et bilan de sortie", () => {
  const disciplines = [
    { name:"Trek", grade:"Initié", level:10, xp:4650, start:4500, next:5500 },
    { name:"Alpinisme", grade:"Maître", level:50, xp:122500, start:122500, next:null },
  ];
  const html = renderBook("athlete", { journey:{ skills:[], activeS:0, disciplines } });
  assert.match(html,/Trek.*Initié · Niv. 10.*max="1000" value="150".*Encore 850 XP/s);
  assert.match(html,/Alpinisme.*Niveau maximum/s);
  const history = [{ ...state.history[0], xp:{ trek:17, trail:0, alpinism:2 } }];
  const report = renderBook("report", { ...state, history });
  assert.match(report,/Expérience gagnée.*Trek.*\+17 XP.*Alpinisme.*\+2 XP/s);
  assert.doesNotMatch(report,/\+0 XP/);
  assert.doesNotMatch(renderBook("report", state), /Expérience gagnée/);
});

test("Les techniques acquises se distinguent des futurs niveaux", () => {
  const techniques = [
    { level:2, name:"Contrôler les fixations", incident:"Crampon desserré", stop:35 },
    { level:5, name:"Retrouver les appuis", incident:"Glissade", stop:25 },
  ];
  const disciplines = [{ name:"Alpinisme", level:2, grade:"Débutant", xp:120, start:100, next:300, techniques }];
  const html = renderBook("athlete", { journey:{ disciplines, skills:[] } });
  assert.match(html,/Techniques · 1 \/ 2.*fixations.*Acquise.*35 s.*appuis.*Niv. 5/s);
});

test("la condition temporaire distingue entraînement et bonus actif", () => {
  const conditioning = [{name:"Force",value:0,max:25200},{name:"Acclimatation",value:15000,max:25200}];
  const html = renderBook("athlete", {journey:{skills:[],conditioning}});
  assert.match(html,/En préparation/);
  assert.match(html,/Bonus actif/);
  assert.match(html,/Dès 2 300 m/);
  assert.match(html,/value="15000"/);
});

test("le parcours distingue le statut, le crédit historique et les spécialisations", () => {
  const skill = {key:"altitude", name:"Acclimatation à l’altitude", detail:"Oxygène", value:300, unit:"min", rank:4, active:4};
  const discipline = {name:"Alpinisme", level:2, grade:"Débutant", xp:140, historical:125, start:100, next:300, specialties:["altitude"]};
  const journey = {...state.journey, guideCount:16, guideTarget:30, level:{number:5,title:"Confirmé",next:[21,"Expert"]},
    disciplines:[discipline], skills:[skill], activeS:0};
  const s = {...state, avatar:{name:"Anne"}, pack:{}, journey};
  const character = renderBook("character",s);
  assert.match(character,/Parcours · Niv. 5 · Confirmé.*Prochain statut · Expert · 16 \/ 21 succès.*Alpinisme.*Niv. 2/s);
  const html = renderBook("athlete",s);
  assert.match(html,/Alpinisme.*Spécialisations · 1.*140 XP.*dont 125 XP estimés.*Acclimatation à l’altitude.*Rang 4/s);
  assert.equal(html.split(skill.name).length,2);
  assert.doesNotMatch(html,/Neuf aptitudes/);
});

test("Personnage relie les niveaux, le prochain statut et la boucle de l’Hospice", () => {
  const trek = { name: "Trek", xp: 132, level: 2, start: 100, next: 300 };
  const climb = { name: "Escalade", xp: 122500, level: 50, start: 122500, next: null };
  const s = {
    avatar: { name: "<Camille>" }, here: { id: "refuge:way/63820853", guarded: true }, pack: { items: [] },
    journey: { disciplines: [trek, climb], guideCount: 0, level: { title: "Novice", number: 1, next: [3, "Explorateur"] },
      distanceM: 0, nextBadges: { distance: { title: "1 km", limit: 1000 } }, skills: [{ name: "Montée", active: 1 }] },
  };
  const html = renderBook("character", s);
  assert.match(html, /&lt;Camille&gt;.*Explorateur · 0\/3 succès/s);
  assert.match(html, /data-av="discipline" data-id="Trek".*max="200" value="32".*32 \/ 200 XP/s);
  assert.match(html, /Escalade.*Niveau maximum/s);
  assert.doesNotMatch(html, /Montée|<Camille>|NaN/);
  assert.match(html, /data-id="hospice-loop"/);
  s.journey.distanceM = 1240;
  s.journey.achievements = ["1 km"];
  s.journey.nextBadges.distance = { title: "3 km", limit: 3000 };
  s.pack.capacityMl = 2000;
  s.pack.items.push({ id: "ceinture-trail-2", kind: "bag", name: "Ceinture", qty: 1, slot: "worn" });
  assert.match(renderBook("character", s), /data-av="reward-bag"/);
  s.pack.items.push({ id: "salomon-adv-skin-5", qty: 0, reserve: 1 });
  assert.match(renderBook("character", s), /data-id="hospice-2".*Encore 1,76 km pour le succès 3 km/s);
  s.here.id = "autre";
  assert.doesNotMatch(renderBook("character", s), /hospice-2/);
});

test("Les premiers exploits apparaissent avant les défis difficiles", () => {
  const journey = { badgeGroups: [["Défis difficiles", ["1 000 km"]], ["Distance cumulée", ["1 km", "3 km"]]] };
  const page = renderBook("feats", { journey }, {});
  assert.match(page, /Distance cumulée.*1 km.*3 km.*Défis difficiles/s);
  assert.equal(journey.badgeGroups[0][0], "Défis difficiles");
});
