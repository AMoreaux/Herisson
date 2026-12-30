import test from "node:test";
import assert from "node:assert/strict";
import { renderBook } from "./adventure-carnet.js";
import { favoriteFeat, toggleFavorite } from "./adventure-feats.js";

const state = {
  avatar: { id: "camille" },
  journey: {
    level: { title: "Explorateur", number: 2, next: [6, "Aventurier"] },
    guideCount: 3,
    badgeGroups: [["Distance cumulée", ["1 km", "3 km"]], ["Sommets", ["Premier sommet", "3 sommets"]],
      ["Découvertes", ["Premier lac"]]],
    achievements: ["1 km", "Ancien succès", "Premier lac", "Premier sommet"],
    nextBadges: { distance: { title: "3 km", limit: 3000 } },
    distanceM: 2180.7,
    stamps: [
      { kind: "sommet", name: "Maladeta", at: 300 },
      { kind: "sommet", name: "<Aneto>", at: 200 },
      { kind: "lac", name: "Lac", at: 100 },
    ],
  },
};

test("le palmarès ouvre les médailles et distingue le total du statut reconnu", () => {
  const view = renderBook("feats", state);
  assert.match(view, /Explorateur.*Niveau 2.*4 \/ 6 exploits.*Encore 3 exploits pour devenir .*Aventurier/s);
  assert.match(view, /aria-pressed="true"[^>]*>Accomplis · 4/);
  assert.match(view, /<h3>Premier sommet<\/h3>.*&lt;Aneto&gt;/s);
  assert.match(view, /Ancien succès/);
  assert.doesNotMatch(view, /Cette sortie|Maladeta|<Aneto>|3 sommets/);
  assert.equal(state.journey.stamps[0].name, "Maladeta");
});

test("seuls les exploits récents et acquis peuvent apparaître en tête de la sortie", () => {
  const moments = [
    { kind: "badge", name: "3 sommets" }, { kind: "place", name: "Premier sommet" },
    { kind: "badge", name: "Premier lac" }, { kind: "badge", name: "Premier lac" },
  ];
  const view = renderBook("feats", { ...state, moments });
  assert.match(view, /<h3>Premier lac<\/h3>.*Cette sortie/s);
  assert.equal(view.match(/data-av="feat"/g).length, 4);
  assert.doesNotMatch(view, /3 sommets/);
});

test("les jauges correspondent aux prochains succès permanents du moteur", () => {
  const pending = renderBook("feats", state, { completed: false });
  assert.match(pending, /Encore 820 m.*max="3000" value="2180.7"/s);
  assert.doesNotMatch(pending, /Mettre à l’honneur|Ancien succès|NaN/);
  const ascent = renderBook("feats", { journey: { badgeGroups: [["Dénivelé cumulé", ["10 000 m D+"]]],
    ascentM: 9999.95, nextBadges: { ascent: { title: "10 000 m D+", limit: 10000 } } } });
  assert.match(ascent, /Encore 1 m D\+/);
  assert.match(ascent, /aria-pressed="true"[^>]*>À accomplir · 1/);
});

test("la mise à l’honneur est réversible et propre à un personnage même sans stockage", () => {
  toggleFavorite(state, "3 km");
  assert.equal(favoriteFeat(state), undefined);
  toggleFavorite(state, "Premier lac");
  assert.equal(favoriteFeat(state), "Premier lac");
  assert.match(renderBook("feats", state), /<h3>Premier lac<\/h3>.*aria-pressed="true".*À l’honneur/s);
  assert.match(renderBook("feats", state, { section: "first-km" }), /<h3>1 km<\/h3>/);
  assert.equal(favoriteFeat({ ...state, avatar: { id: "autre" } }), undefined);
  assert.equal(favoriteFeat({ ...state, journey: { achievements: [] } }), undefined);
  assert.deepEqual(state.journey.achievements, ["1 km", "Ancien succès", "Premier lac", "Premier sommet"]);
  toggleFavorite(state, "Premier lac");
  assert.equal(favoriteFeat(state), undefined);
});

test("les nouvelles médailles expliquent les tampons et les primes de retour", () => {
  const passportGoals = {
    "Miroirs d’altitude": ["lac", 4, 3],
    "Grand tour du massif": ["tour", 7, 12],
    "Les quinze géants": ["legendary", 2, 15],
    "Retour au bercail": ["return", 0, 1],
  };
  const journey = {
    achievements: ["Miroirs d’altitude"],
    badgeGroups: [["Exploration", ["Miroirs d’altitude", "Dix lacs d’azur", "Par-delà les cols", "Dix passages",
      "Tour d’horizon", "Grand tour du massif", "Trio légendaire", "Les quinze géants"]],
      ["Retours au refuge", ["Retour au bercail"]]],
    passportGoals,
    stamps: [
      ...[4, 1, 3, 2].map(n => ({ kind: "lac", name: "<Lac " + n + ">", at: n * 1000 })),
      { kind: "sommet" }, { kind: "sommet" }, { kind: "col" }, { kind: "refuge" },
    ],
  };
  const earned = renderBook("feats", { journey });
  assert.match(earned, /3 lacs distincts<br>&lt;Lac 3&gt;/);
  assert.doesNotMatch(earned, /Lac 4|<Lac/);
  const challenge = feat => renderBook("feats", { journey }, { completed: false, feat });
  assert.match(challenge("Grand tour du massif"), /7 \/ 12 tampons.*✓ lacs 3\/3.*cols 1\/3.*sommets 2\/3.*refuges 1\/3/s);
  assert.match(challenge("Les quinze géants"), /#crown.*2 \/ 15 sommets légendaires.*cordée/s);
  assert.match(challenge("Retour au bercail"), /0 \/ 1 retour<.*sans secours/s);
});
