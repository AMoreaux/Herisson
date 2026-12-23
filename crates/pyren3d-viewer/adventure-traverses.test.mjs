import test from "node:test";
import assert from "node:assert/strict";
import { expeditionProgress, expeditions, traverseStages } from "./adventure-expeditions.js";
import { boards, expeditionScores } from "./adventure-records-board.js";

const start = { id: "hut", name: "Départ", guarded: true };
const stops = Array.from({ length: 5 }, (_, i) => ({ id: "s" + i, name: "Étape " + i, metres: 1000 }));
const traverses = [2, 3, 5].map(days => ({
  id: "trek:" + days, stops: stops.slice(0, days), times: [], cost: 50 * (days - 1),
}));
const state = {
  here: start, traverses, offers: [], journey: { rewards: {} }, status: { room: start.id, size: 1 },
  savedPlan: { ids: [] },
};

test("une fiche par durée, calcul sur demande et une nuit entre chaque étape", () => {
  for (const trek of traverses) {
    const html = expeditions("board", state, { trips: [], quest: trek.id }, assert.fail);
    assert.equal(html.match(/class="av-quest-row av-trek"/g).length, 3);
    assert.match(html, /data-av="traverse-start"/);
    assert.match(html, /data-av="quest-scores"/);
    assert.ok(html.includes(trek.cost + " gouttes"));
    assert.doesNotMatch(html, /NaN|undefined/);
    const stages = traverseStages(trek);
    assert.equal(stages.at(-1), trek.stops.at(-1).id);
    assert.equal(stages.length, trek.stops.length);
    for (const [i, stage] of stages.slice(0, -1).entries()) {
      assert.deepEqual(stage, { id: stops[i].id, night: "refuge", stay: { service: "sleep", hours: 8 } });
    }
  }
});

test("une traversée ne remplace jamais un plan et ne démarre pas en chemin", () => {
  const ui = { trips: [], quest: "trek:5" };
  for (const data of [{ savedPlan: { ids: ["a"] } }, { here: null }, { status: { busy: 1 } }]) {
    assert.doesNotMatch(expeditions("board", { ...state, ...data }, ui), /data-av="traverse-start"/);
  }
  assert.equal(expeditionProgress({ planStep: 2, traverse: { total: 5, next: "Llauset" } }), "Étape 3/5 · Llauset");
});

const result = (id, seconds, extra = {}) => ({
  id, runner: id, name: id, kind: "segment", from: start.id, to: "s0", via: [], conditions: { team: 1 }, seconds, ...extra,
});

test("les performances privées ne sont jamais classées avec le public ou additionnées sur plusieurs jours", () => {
  const board = [result("<Anna>", 125), result("Hors course", 45, { assisted: true }),
    result("Autre départ", 75, { from: "other" }), result("Autre trajet", 90, { via: ["x"] }),
    result("Retiré", 2, { published: false }), result("Étape suivante", 201, { from: "s0", to: "s1" })];
  const html = expeditionScores(start, stops, [{ seconds: 12345, metres: 50001, up: 1340 }], [result("local", 63)], board);
  assert.match(html, /03:25:45/);
  assert.match(html, /01:03/);
  assert.match(html, /02:05/);
  assert.match(html, /&lt;Anna&gt;/);
  assert.match(html, /Étape suivante/);
  assert.doesNotMatch(html, /Hors course|Autre départ|Autre trajet|Retiré|<Anna>|local/);
  const guest = expeditionScores(start, stops, [], [], [], "Hors ligne");
  assert.equal(guest.match(/Hors ligne/g).length, 1);
  assert.match(guest, /Aucune traversée/);
});

test("les records de sommet séparent solo et cordée et gardent les ex æquo", () => {
  const summit = { ...stops[0], kind: "sommet" };
  const board = [result("A", 134, { kind: "summit" }), result("B", 134, { kind: "summit" }),
    result("C", 100, { kind: "summit", conditions: { team: 3 } })];
  const html = expeditionScores(start, [summit], [], [], board);
  assert.match(html, /Solo.*<td>1<\/td><td>A.*<td>1<\/td><td>B.*Cordée.*<td>1<\/td><td>C/s);
});

const finish = (id, seconds, extra) => result(id, seconds, {
  kind: "traverse", to: "s4", via: ["s0", "s1", "s2", "s3"],
  metres: 55170, ascent: 2600, published: true, ...extra,
});

test("classement de la traversée complète, ordre des refuges, ex æquo et rang hors du top cinq", () => {
  const board = [
    finish("Absent", 1, { published: false }),
    finish("Inversé", 2, { via: ["s1", "s0", "s2", "s3"] }),
    finish("Raccourci", 3, { via: ["s0", "s2", "s3"] }),
    finish("Autre départ", 4, { from: "other" }),
    finish("Groupe", 5, { conditions: { team: 2 } }),
    finish("Évacuation", 6, { assisted: true }),
    finish("Ancien", 91000, { runner: "Lou" }),
    finish("Lou", 90000), finish("<Ana>", 90000), finish("Sam", 90012),
    finish("Léa", 90019), finish("Zoé", 90021), finish("Sixième", 90025),
    finish("Alex", 90033, { mine: true }),
  ];
  const html = expeditionScores(start, stops, [], [finish("Privé", 50)], board);
  const podium = html.split("</table>")[0];
  assert.match(podium, /Classement public · 5 jours · Solo/);
  assert.match(podium, /<td>1<\/td><td>Lou.*25:00:00.*<td>1<\/td><td>&lt;Ana&gt;.*<td>3<\/td><td>Sam/s);
  assert.match(podium, /av-own-time.*<td>7<\/td><td>Alex \(moi\)/s);
  assert.doesNotMatch(podium, /Absent|Inversé|Raccourci|Autre départ|Groupe|Évacuation|Ancien|Sixième|Privé|<Ana>/);
  assert.match(expeditionScores(start, stops, [], [], []), /Aucun chrono publié sur cette traversée/);
});

test("une traversée vérifiée se publie et se retire sans accès à un fantôme", () => {
  const render = consent => boards({ attempts: [], longest: 0, highest: 0 }, {
    ready: true, board: [], mine: [finish("Lou", 86500, {
      consent, published: consent, revision: 1, finishName: "Portillon", startName: "Hospice",
    })],
  }, {});
  assert.match(render(false), /Portillon · Vérifié · privé.*Traversée · 5 jours · Solo.*Publier le chrono/s);
  assert.match(render(true), /Retirer le chrono/);
  assert.doesNotMatch(render(true), /Partager le fantôme|data-ar="share"|<option.*Portillon/);
});

test("classements par cordée et par taille, avec un seul temps pour chaque groupe", () => {
  const rope = (id, seconds, team, extra) => finish(id, seconds, { conditions: { team }, ...extra });
  const board = [finish("Solo", 80000),
    rope("A · B", 87000, 2), rope("A · B · <C>", 91000, 3, { runner: "abc", mine: true }),
    rope("Ancien temps", 92000, 3, { runner: "abc" }), rope("D · E · F", 91000, 3),
    rope("G · H · I · J", 97000, 4), rope("Non publié", 70000, 3, { published: false }),
    rope("Autre trajet", 71000, 3, { via: ["s2"] }),
    rope("Remplacement", 68000, 3, { conditions: { team: 3, changed: true } })];
  const render = category => expeditionScores(start, stops, [], [], board, "", category);
  assert.match(render("rope"), /<td>2<\/td>\s*<td>A · B · &lt;C&gt;<small>Ma cordée/);
  assert.match(render("rope"), /G · H · I · J/);
  assert.doesNotMatch(render("rope"), /Ancien temps|Solo|Non publié|Autre trajet|Remplacement|<C>/);
  assert.equal(render("3").match(/<td>1<\/td>/g).length, 2);
  assert.doesNotMatch(render("3"), /G · H · I · J|<td>A · B<\/td>/);
  assert.doesNotMatch(render("solo"), /Ma cordée|G · H · I · J/);
  assert.match(expeditionScores(start, stops, [], [], [], "", "rope"), /Aucune cordée classée/);
});

test("l’accord individuel pour une traversée collective ne publie ni fantôme ni charge", () => {
  const render = consent => boards({ attempts: [], longest: 0, highest: 0 }, {
    ready: true, board: [], mine: [finish("A · B · C", 86500, {
      conditions: { team: 3 }, consent, approvalCount: 2, published: false, revision: 3,
      finishName: "Portillon", startName: "Hospice",
    })],
  }, {});
  assert.match(render(false), /Traversée · 5 jours · Cordée de 3.*Donner mon accord/s);
  assert.match(render(true), /Accords en attente.*Retirer mon accord.*2 sur 3/s);
  assert.doesNotMatch(render(true), /data-ar="share"|data-ar="weight"/);
});
