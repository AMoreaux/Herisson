import test from "node:test";
import assert from "node:assert/strict";
import { tracking } from "./adventure-verified.js";

function fixture(resume, display = {}) {
  let owner = "account",
    active = false;
  const frame = { avatar: "runner", position: [0, 0], line: "parking:way/1530149422" };
  const messages = [],
    calls = [],
    orders = [];
  let lose = false,
    incident;
  const questions = [], progress = [], anchors = [], delays = [];
  let unavailable = 0, clock = 0, roping = false;
  const request = async (body) => {
    calls.push(body);
    if (roping) {
      roping = false;
      throw Error("La cordée a changé. Reprends le suivi.");
    }
    if (unavailable > 0) {
      unavailable--;
      throw Error("Cordée en attente. Reprenez ensemble le suivi.");
    }
    if (lose) {
      lose = false;
      throw new TypeError("lost reply");
    }
    assert.equal(body.owner, "account");
    const current = incident;
    incident = undefined;
    return {
      revision: body.op === "read" ? 0 : body.revision + 1,
      display:
        body.op === "read"
          ? (resume ?? null)
          : { position: [0, 0], seconds: 1, incident: current, consumed: 1, achievements: ["Premier col"], ...display },
    };
  };
  const command = (op, { command, avatar, incident, achievements, anchor }) => {
    if (anchor) anchors.push(anchor);
    if (achievements) progress.push(achievements);
    assert.equal(op, "verification");
    assert.equal(avatar, "runner");
    if (command === "incident") questions.push(incident);
    if (command === "begin") active = true;
    if (command === "end") active = false;
    return { ...frame, active, inputs: command === "pull" ? orders.splice(0) : undefined };
  };
  const t = tracking({
    owner,
    avatar: frame.avatar,
    command,
    notify: (m) => messages.push(m),
    request,
    now: () => clock,
    delay: async ms => { delays.push(ms); clock += ms; },
    identity: () => owner,
  });
  return {
    t,
    frame,
    calls,
    orders,
    messages,
    questions,
    progress, anchors, delays,
    elapse: ms => { clock += ms; },
    rope: () => { roping = true; },
    unavailable: n => { unavailable = n; },
    interrupt: (value) => (incident = value),
    switchAccount: () => (owner = "other"),
    lost: () => (lose = true),
    rescue: () => (active = false),
  };
}
test("suivi volontaire, un seul lot à la fois, pause sans trafic et réponse perdue", async () => {
  const f = fixture();
  await f.t.read();
  assert.equal(f.t.status().active, false);
  await f.t.begin(true);
  await f.t.flush();
  assert.equal(f.calls.length, 2);
  f.orders.push({ aim: [1, 0], effort: 60, boost: false }, { action: { op: "sleep" } }, { rest: 1 });
  f.lost();
  await Promise.all([f.t.flush(), f.t.flush()]);
  assert.deepEqual(f.calls[2], f.calls[3]);
  assert.equal(f.calls[2].inputs.length, 3);
  f.orders.push({ rest: 2 });
  await f.t.end();
  assert.equal(f.calls[4].revision, 2);
  assert.equal(f.t.status().active, false);
});
test("un changement de compte, un secours ou un personnage distant arrête la vérification", async () => {
  for (const action of ["switchAccount", "rescue"]) {
    const f = fixture();
    await f.t.read();
    await f.t.begin(true);
    f[action]();
    f.orders.push({ aim: [20, 20], effort: 100, boost: true });
    await f.t.flush();
    assert.equal(f.calls.length, 2);
    assert.equal(f.t.status().active, false);
  }
  const f = fixture();
  await f.t.read();
  await f.t.begin(true);
  await f.t.end();
  f.frame.position = [900, 3200];
  await f.t.begin(false);
  assert.match(f.t.status().error, /position/);
});

test("un seul départ commun à toutes les nouvelles aventures", async () => {
  const { avatarForm } = await import("./adventure-avatar.js");
  assert.match(avatarForm(), /Hospice de France/);
  assert.doesNotMatch(avatarForm(), /name="approach"|Besurta|Rencluse/);
});

test("un imprévu suspend le lot, la réponse précède les pas restants même après une réponse perdue", async () => {
  const f = fixture();
  await f.t.read();
  await f.t.begin(true);
  const step = (x) => ({ aim: [x, 0], effort: 60, boost: false });
  const incident = { episode: "a", kind: "cold", choices: [{ id: "a-rest" }] };
  f.interrupt(incident);
  f.orders.push(step(1), step(2));
  await f.t.flush();
  assert.deepEqual(f.questions, [incident]);
  await f.t.flush();
  assert.equal(f.calls.length, 3);
  const decision = { action: { op: "decide", choice: "a-rest" } };
  f.orders.push(decision, step(3));
  f.lost();
  await f.t.flush();
  assert.deepEqual(f.calls[3].inputs, [decision, step(2), step(3)]);
  assert.deepEqual(f.calls[3], f.calls[4]);
  assert.equal(f.t.status().active, true);
});

test("reconnexion sur un incident ouvert, avec ou sans décision déjà enregistrée", async () => {
  const incident = { episode: "a", kind: "cold", choices: [{ id: "a-rest" }] };
  for (const answered of [false, true]) {
    const f = fixture({ position: [0, 0], seconds: 600, incident });
    await f.t.read();
    assert.equal(f.questions.length, 0);
    if (answered) f.frame.answer = "a-rest";
    await f.t.begin(false);
    assert.deepEqual(f.questions, [incident]);
    await f.t.flush();
    if (answered) assert.deepEqual(f.calls[1].inputs, [{ action: { op: "decide", choice: "a-rest" } }]);
    else assert.equal(f.calls.length, 1);
    await f.t.flush();
    assert.equal(f.calls.length, answered ? 2 : 1);
  }
});

test("le suivi transmet les succès à la reprise puis seulement quand ils changent", async () => {
  const f = fixture({ position: [0, 0], achievements: [] });
  await f.t.read();
  await f.t.begin(false);
  assert.deepEqual(f.progress, [[]]);
  for (let i = 0; i < 2; i++) {
    f.orders.push({ aim: [1, 0] });
    await f.t.flush();
  }
  assert.deepEqual(f.progress, [[], ["Premier col"]]);
  assert.ok(f.t.status().active);
  assert.ok(f.calls.every(body => !("achievements" in body)));
});

test("le suivi distingue départ vérifié, cordée perdue et arrivée en attente", async () => {
  for (const complete of [true, false]) {
    const display = { traverseTeam: null };
    const f = fixture(null, display);
    await f.t.read();
    await f.t.begin(true);
    const start = { action: { op: "traverse-start", team: 3, days: 5, from: "hut" } };
    f.orders.push(start);
    await f.t.flush();
    assert.match(f.messages.at(-1), /Départ non vérifié/);
    display.traverseTeam = 3;
    f.orders.push(start);
    await f.t.flush();
    assert.match(f.messages.at(-1), /cordée · 3/);
    display.traverseTeam = null;
    display.traverseFinished = complete;
    f.orders.push({ aim: [1, 0], effort: 60, boost: false });
    await f.t.flush();
    assert.match(f.messages.at(-1), complete ? /Arrivée vérifiée/ : /Cordée modifiée/);
  }
});

test("Vénasque : les derniers pas précèdent l’entrée et les achats, sans temps inventé", async () => {
  const door = [2204.021529, 4463.467896];
  const display = { position: [2208.441432, 4461.823001] };
  const f = fixture(null, display);
  f.frame.position = door;
  await f.t.read();
  await f.t.begin(true);
  const step = { aim: door, effort: 60, boost: false };
  const enter = { action: { op: "enter" } };
  const buy = { action: { op: "buy", id: "soupe" } };
  f.orders.push(step, { ...enter, door }, buy);
  await f.t.flush();
  assert.deepEqual(f.calls.at(-1).inputs, [step]);
  const count = f.calls.length;
  await f.t.flush();
  assert.equal(f.calls.length, count);
  assert(f.t.status().active);
  display.position = [2203.986452, 4462.223249];
  f.orders.push(step, step, step);
  await f.t.flush();
  assert.deepEqual(f.calls.slice(count).map(c => c.inputs), [[step, step, step], [enter, buy]]);
  assert(f.t.status().active);
});

test("une sortie immédiate du refuge ne bloque pas la file de vérification", async () => {
  const door = [2, 0];
  let replies = 0;
  const f = fixture(null, { get position() { return ++replies === 1 ? [0, 0] : door; } });
  await f.t.read();
  await f.t.begin(true);
  const enter = { action: { op: "enter" } };
  const exit = { action: { op: "exit" } };
  const step = { aim: [4, 0], effort: 60, boost: false };
  const next = { ...step, aim: [5, 0] };
  f.orders.push({ ...enter, door }, exit, step, next);
  await f.t.flush();
  assert.deepEqual(f.calls.slice(2).map(c => c.inputs), [[{ ...step, aim: door }], [enter, exit, next]]);
  assert(f.t.status().active);
});

test("à la porte, huit pas après le dernier lot attendent leur budget serveur", async () => {
  const door = [1, 0];
  const display = { position: [0, 0] };
  const f = fixture(null, display);
  await f.t.read();
  await f.t.begin(true);
  display.position = door;
  const step = { aim: door, effort: 60, boost: false };
  f.orders.push(step, { action: { op: "enter" }, door }, ...Array(8).fill(step));
  await f.t.flush();
  assert.deepEqual(f.delays, [2462]);
  assert.deepEqual(f.anchors, [[0, 0], door, door]);
  assert.equal(f.calls[3].inputs.length, 9);
  // The next periodic send follows the door confirmation by only 550 ms.
  f.elapse(550);
  f.orders.push(...Array(11).fill(step));
  await f.t.flush();
  assert.deepEqual(f.delays, [2462, 2835]);
  assert.equal(f.calls[4].inputs.length, 11);
  f.elapse(4200);
  f.orders.push(...Array(11).fill(step));
  await f.t.flush();
  assert.equal(f.delays.length, 2);
  assert(f.t.status().active);
});

test("une cordée momentanément en attente conserve le lot et le suivi", async () => {
  const f = fixture();
  await f.t.read();
  await f.t.begin(true);
  f.unavailable(2);
  const step = { aim: [1, 0], effort: 60, boost: false };
  f.orders.push(step);
  await f.t.flush();
  assert.deepEqual(f.delays, [800, 1600]);
  assert.deepEqual(f.calls[2], f.calls[4]);
  assert.equal(f.t.status().row.revision, 2);
  assert(f.t.status().active);
  f.unavailable(4);
  f.orders.push(step);
  await f.t.flush();
  assert(!f.t.status().active);
  assert.match(f.t.status().error, /Cordée en attente/);
});

test("après un imprévu les 53 pas restants passent en deux lots sans double débit", async () => {
  const f = fixture();
  await f.t.read();
  await f.t.begin(true);
  const steps = Array.from({ length: 54 }, (_, x) => ({ aim: [x, 0], effort: 60, boost: false }));
  f.interrupt({ episode: "heat", kind: "hot" });
  f.orders.push(...steps.slice(0, 35));
  await f.t.flush();
  f.elapse(6000);
  const answer = { action: { op: "decide", choice: "slow" } };
  f.orders.push(answer, ...steps.slice(35));
  await f.t.flush();
  assert.deepEqual(f.calls[3].inputs, [answer, ...steps.slice(1, 49)]);
  assert.deepEqual(f.calls[4].inputs, steps.slice(49));
  // The previous lot left 750 ms of the server credit.
  assert.deepEqual(f.delays, [789]);
  assert(f.t.status().active);
});

test("une échéance pendant une requête déclenche la lecture des pas suivants", async () => {
  const f = fixture();
  await f.t.read();
  await f.t.begin(true);
  const step = { aim: [1, 0], effort: 55, boost: false };
  f.orders.push(step);
  const sending = f.t.flush();
  f.orders.push(step, step);
  await f.t.flush();
  await sending;
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.calls.slice(2).map(c => c.inputs), [[step], [step, step]]);
  assert.equal(f.t.status().row.revision, 3);
});

test("encordement pendant le calcul du lot au refuge", async () => {
  const display = { team: 1 };
  const f = fixture(null, display);
  await f.t.read();
  await f.t.begin(true);
  f.rope();
  display.team = 2;
  f.orders.push({ aim: [0, 0], effort: 60, boost: false });
  await f.t.flush();
  assert.deepEqual(f.calls[2], f.calls[3]);
  assert.deepEqual(f.delays, [800]);
  assert.equal(f.t.status().row.display.team, 2);
  assert.equal(f.t.status().row.revision, 2);
  assert(f.t.status().active);
});

test("reprise après un réveil hors ligne, aucune durée du client ne fait foi", async () => {
  for (const resting of [true, false]) {
    const f = fixture({ position: [0, 0], rest: { kind: "sleep", remaining: 8800 } });
    f.frame.resting = resting;
    await f.t.read();
    await f.t.begin(false);
    await f.t.flush();
    if (resting) assert.equal(f.calls.length, 1);
    else assert.deepEqual(f.calls[1].inputs, [{ action: { op: "wake" } }]);
    await f.t.flush();
    assert.equal(f.calls.length, resting ? 1 : 2);
  }
});

test("un repos commencé sans suivi reste personnel jusqu’au réveil", async () => {
  for (const fresh of [true, false]) {
    const f = fixture({ position: [0, 0], rest: null });
    await f.t.read();
    f.frame.resting = true;
    await f.t.begin(fresh);
    assert.equal(f.t.status().active, false);
    assert.match(f.t.status().error, /après le réveil/);
    assert.equal(f.calls.length, 1);
    f.frame.resting = false;
    await f.t.begin(fresh);
    assert.equal(f.t.status().active, true);
    await f.t.flush();
    assert.deepEqual(f.calls.map(c => c.op), fresh ? ["read", "begin"] : ["read"]);
  }
});
