import test from "node:test";
import assert from "node:assert/strict";
import { skillAtlas, skillAction, trackedSkill } from "./adventure-skills.js";

function fixture(id) {
  const beginner = { grade: "Débutant", level: 1, xp: 33, start: 0, next: 100 };
  const trek = { ...beginner, name: "Trek", specialties: ["climb"], techniques: [
    { level: 2, xp: 100, name: "Ajuster le laçage", incident: "Ampoule", rest: 30, stop: 20 },
    { level: 5, xp: 1000, name: "Recouper les repères", incident: "Brouillard sur le glacier", rest: 75, stop: 50 },
  ] };
  const ice = { ...beginner, name: "Alpinisme", specialties: ["ice"],
    techniques: [{ level: 2, xp: 100, name: "Contrôler les fixations", incident: "Crampon desserré", rest: 55, stop: 35 }] };
  return {
    avatar: { id, name: "Camille <A>" },
    journey: {
      level: { title: "Novice" }, pin: "sommet:1", disciplines: [ice, trek],
      skills: [{ name: "Endurance en montée", key: "climb", active: 1, rank: 2, value: 520, next: 2500, unit: "m" }],
      mountainSkills: [{ name: "Progression sur glace", key: "ice", active: 1, rank: 1, value: 10, next: 40, unit: "m" }],
    },
  };
}

const select = (s, gear, av, id) => skillAction({ dataset: { av, id } }, s, gear);

function storage(t, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value, configurable: true });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  });
}

test("la carte montre le gain d’une technique et la pratique vers le rang suivant", () => {
  const s = fixture("trek");
  const html = skillAtlas(s, {}, "<p>Forme</p>");
  assert.match(html, /Camille &lt;A&gt;/);
  assert.match(html, /33 \/ 100 XP/);
  assert.match(html, /Ajuster le laçage.*30 s → <strong>20 s.*67 XP/s);
  assert.match(html, /Rang 1 actif · Rang 2 au réveil/);
  assert.match(html, /max="2500" value="520"/);
  assert.doesNotMatch(html, /Progression sur glace|undefined|NaN/);
  assert.doesNotMatch(html, /<details|<summary/);
  assert.match(html, /<h3>Spécialisations.*<h3>Statistiques et condition physique<\/h3>.*Forme/s);
  const gear = {};
  assert.equal(select(s, gear, "skill-discipline", "Alpinisme"), true);
  const ice = skillAtlas(s, gear);
  assert.match(ice, /Contrôler les fixations.*55 s → <strong>35 s.*Activation immédiate/s);
  assert.doesNotMatch(ice, /Endurance en montée/);
});

test("l’objectif épinglé est propre au personnage et indépendant de l’expédition", t => {
  // A real browser stores this alongside the preferences, outside the save.
  const store = new Map();
  storage(t, {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
    removeItem: key => store.delete(key),
  });
  const s = fixture("camille");
  const gear = {};
  const initial = structuredClone(s);
  assert.equal(select(s, gear, "skill-node", "5"), true);
  assert.equal(select(s, gear, "skill-pin", "5"), true);
  assert.deepEqual(s, initial);
  assert.deepEqual(trackedSkill(s), { discipline: "Trek", level: 5, name: "Recouper les repères", remaining: 967, achieved: false });
  assert.equal(trackedSkill(fixture("autre")), null);
  assert.match(skillAtlas(fixture("camille")), /967 XP.*Arrêter le suivi/s);
  Object.assign(s.journey.disciplines[1], { level: 5, start: 1000, xp: 1010, next: 1500 });
  assert.match(skillAtlas(s), /10 \/ 500 XP.*Disponible lors de cet incident/s);
  assert.equal(trackedSkill(s).achieved, true);
  assert.equal(trackedSkill(s).remaining, 0);
  assert.equal(select(s, gear, "skill-pin", "5"), true);
  assert.equal(trackedSkill(s), null);
  assert.equal(store.size, 0);
  assert.equal(select(s, gear, "skill-pin", "5"), false);
});

test("sans stockage disponible, on peut remplacer ou retirer l’objectif dans la session", t => {
  storage(t, null);
  const s = fixture("session");
  const gear = {};
  assert.equal(select(s, gear, "skill-node", "99"), false);
  assert.equal(select(s, gear, "skill-discipline", "Inconnue"), false);
  assert.equal(select(s, gear, "skill-pin", "2"), true);
  assert.match(skillAtlas(s, gear), /cette session/);
  select(s, gear, "skill-discipline", "Alpinisme");
  assert.equal(select(s, gear, "skill-pin", "2"), true);
  assert.equal(trackedSkill(s).discipline, "Alpinisme");
  assert.equal(select(s, gear, "skill-pin", "2"), true);
  assert.equal(trackedSkill(s), null);
});

test("au dernier niveau, les techniques restent consultables sans faux objectif", () => {
  const s = fixture("max");
  Object.assign(s.journey.disciplines[1], { xp: 122500, level: 50, grade: "Maître", start: 122500, next: null });
  const html = skillAtlas(s);
  assert.match(html, /Niveau maximum.*Techniques · 2 \/ 2.*Disponible lors de cet incident/s);
  assert.doesNotMatch(html, /skill-pin|NaN|undefined/);
});

test("les quatre paliers d’alpinisme sont consultables même si un ancien suivi est invalide", t => {
  const s = fixture("glacier");
  let bookmark = "{";
  storage(t, { getItem: () => bookmark });
  assert.equal(trackedSkill(s), null);
  bookmark = JSON.stringify({ discipline: "Alpinisme", level: 99 });
  const gear = { discipline: "Alpinisme" };
  s.journey.disciplines[0].techniques.push(
    { level: 5, xp: 1000, name: "Retrouver les appuis cramponnés", incident: "Glissade sur glace", rest: 40, stop: 25 },
    { level: 10, xp: 4500, name: "Reprendre le piolet", incident: "Piolet échappé", rest: 35, stop: 25 },
    { level: 20, xp: 19000, name: "Lire le relief enneigé", incident: "Pont de neige fragile", rest: 90, stop: 60 },
  );
  assert.equal(trackedSkill(s), null);
  assert.equal(select(s, gear, "skill-node", "20"), true);
  const html = skillAtlas(s, gear);
  assert.equal(html.match(/data-av="skill-node"/g).length, 4);
  assert.match(html, /Lire le relief enneigé.*90 s → <strong>60 s.*18\s967 XP/s);
  assert.match(html, /data-av="skill-pin" data-id="20"/);
});
