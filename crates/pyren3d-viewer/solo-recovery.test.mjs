import test from "node:test";
import assert from "node:assert/strict";
import { createRecorder, usableSave, saveSummary } from "./solo-recovery.js";

const checkpoint = { version: 1, runId: "race", name: "Vénasque", seconds: 123,
  distance: 1400, total: 7000, paused: false, data: "opaque" };
const savedAt = Date.UTC(2026, 8, 1);
const record = { checkpoint, savedAt, writer: "one" };

test("la reprise n’annonce ni un enregistrement obsolète ni des valeurs invalides", () => {
  assert.equal(usableSave(record, savedAt + 1), true);
  assert.equal(usableSave(record, savedAt + 7 * 86400000), false);
  assert.equal(usableSave(null, savedAt), false);
  for (const bad of [{data:""}, {version:2}, {runId:null}, {distance:NaN}, {seconds:-1}])
    assert.equal(usableSave({...record, checkpoint: {...checkpoint,...bad}}, savedAt), false);
  assert.match(saveSummary(record), /Vénasque.*1,4.*7,0.*km/);
});

function fixture() {
  const writes = [], messages = [];
  let now = savedAt, captures = 0, owner = "user", writable = true;
  const recorder = createRecorder({
    owner: () => owner, clock: () => now,
    capture() { captures++; return { checkpoint }; },
    async write(id, expected, next) {
      writes.push([id, expected, next]);
      if (!writable) throw new Error("quota");
      return true;
    },
    notify: msg => messages.push(msg),
  });
  return { recorder, writes, messages, captures: () => captures,
    wait: ms => now += ms, block: () => writable = false, logout: () => owner = null };
}

test("départ, intervalle, pause et masquage enregistrent, la fin efface une seule sortie", async () => {
  const { recorder, writes, wait, captures } = fixture();
  await recorder.tick(checkpoint);
  assert.equal(captures(), 0);
  recorder.begin(null);
  await recorder.tick(checkpoint);
  wait(14999);
  await recorder.tick(checkpoint);
  assert.equal(captures(), 1);
  wait(1);
  await recorder.tick(checkpoint);
  const pause = { ...checkpoint, paused: true };
  await recorder.tick(pause);
  wait(30000);
  await recorder.tick(pause);
  await recorder.flush();
  assert.equal(captures(), 4);
  assert.equal(writes[0][1], null);
  assert.equal(writes[1][1], writes[0][2].writer);
  await recorder.end("other");
  assert.equal(writes.length, 4);
  await recorder.end("race");
  await recorder.flush();
  assert.deepEqual(writes.at(-1), ["user", writes[0][2].writer, null]);
  assert.equal(writes.length, 5);
});

test("une déconnexion ne transfère jamais le point de reprise au compte suivant", async () => {
  const { recorder, writes, logout } = fixture();
  recorder.begin(record);
  await recorder.tick({ ...checkpoint, paused: true });
  assert.equal(writes[0][1], record.writer);
  logout();
  await recorder.flush();
  await recorder.end("race");
  assert.equal(writes.length, 1);
});

test("quota refusé, la course continue et le joueur sait que la reprise est indisponible", async () => {
  const { recorder, messages, block } = fixture();
  block();
  recorder.begin(record);
  await recorder.tick(checkpoint);
  assert.match(messages.at(-1), /indisponible/i);
});

test("une écriture refusée par un autre onglet interdit les écrasements suivants", async () => {
  let writes = 0;
  const recorder = createRecorder({
    owner: () => "user", clock: () => savedAt, capture: () => ({ checkpoint }),
    async write() { writes++; return false; }, notify() {},
  });
  recorder.begin(record, checkpoint.runId);
  await recorder.tick(checkpoint);
  await recorder.flush();
  await recorder.end(checkpoint.runId);
  assert.equal(writes, 1);
});

test("l’arrêt confirmé pendant une écriture efface aussi le dernier point de reprise", async () => {
  const { recorder, writes } = fixture();
  recorder.begin(record, checkpoint.runId);
  recorder.tick(checkpoint);
  await recorder.end(checkpoint.runId);
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1], ["user", writes[0][2].writer, null]);
});

test("une reprise abandonnée avant le premier affichage enlève la copie initiale", async () => {
  const { recorder, writes } = fixture();
  recorder.begin(record, checkpoint.runId);
  await recorder.end(checkpoint.runId);
  assert.deepEqual(writes, [["user", record.writer, null]]);
});

test("les longs parcours espacent les écritures tout en enregistrant chaque pause", async () => {
  const { recorder, wait, captures } = fixture();
  const long = { ...checkpoint, length: 42000 };
  recorder.begin(null);
  await recorder.tick(long);
  wait(15000);
  await recorder.tick(long);
  assert.equal(captures(), 1);
  wait(15000);
  await recorder.tick(long);
  await recorder.tick({ ...long, paused: true });
  assert.equal(captures(), 3);
});

test("une sortie interrompue au départ affiche les premiers mètres parcourus", () => {
  assert.match(saveSummary({ ...record, checkpoint: { ...checkpoint, distance: 18.4 } }), /18 m/);
});

test("le retrait du profil annule aussi les écritures encore en attente", async () => {
  const { recorder, writes } = fixture();
  recorder.begin(null);
  const pending = recorder.tick(checkpoint);
  recorder.forget();
  await pending;
  await recorder.flush();
  assert.equal(writes.length, 0);
});

test("à ×50, cinq minutes simulées déclenchent un point avant le délai réel", async () => {
  const { recorder, captures, wait } = fixture();
  recorder.begin(null);
  const state = { ...checkpoint, length: 42000, time: checkpoint.seconds };
  await recorder.tick(state);
  wait(5900);
  await recorder.tick({ ...state, time: state.time + 295 });
  assert.equal(captures(), 1);
  wait(100);
  await recorder.tick({ ...state, time: state.time + 300 });
  assert.equal(captures(), 2);
});

test("une écriture lente ou un historique trop lourd ne relancent pas la capture à chaque image", async () => {
  const pending = Promise.withResolvers();
  let captures = 0;
  const recorder = createRecorder({
    owner: () => "user", clock: () => savedAt, write: () => pending.promise, notify() {},
    capture() {
      if (++captures > 1) throw new Error("trop volumineux");
      return { checkpoint };
    },
  });
  recorder.begin(null);
  const tick = time => recorder.tick({ ...checkpoint, time });
  const initial = tick(checkpoint.seconds);
  await tick(450);
  assert.equal(captures, 1);
  pending.resolve(true);
  await initial;
  await tick(460);
  await tick(470);
  assert.equal(captures, 2);
});

function exitFixture() {
  const checkpointOnPause = { ...checkpoint, paused: true };
  const writes = [], exits = [], pending = Promise.withResolvers();
  let activeOwner = "user";
  const recorder = createRecorder({
    owner: () => activeOwner, clock: () => savedAt,
    capture: () => ({checkpoint: checkpointOnPause}),
    async write(id, expected, next) {
      writes.push(next);
      if (writes.length === 2) return pending.promise;
      return true;
    },
    notify() {},
  });
  recorder.begin(record, checkpoint.runId);
  const enter = () => recorder.tick(checkpointOnPause);
  const leave = () => recorder.saveAndQuit(checkpoint.runId, saved => {
    exits.push(saved);
    return { suspended: true };
  });
  return { recorder, enter, leave, writes, exits, pending, logout: () => activeOwner = null };
}

test("sauvegarder et quitter attend la transaction et préserve le point après la fermeture", async () => {
  const { recorder, enter, leave, writes, exits, pending } = exitFixture();
  await enter();
  const result = leave();
  assert.equal(await leave(), false);
  assert.deepEqual(exits, []);
  pending.resolve(true);
  assert.equal(await result, true);
  assert.deepEqual(exits, [{runId: "race", seconds: 123}]);
  await recorder.flush();
  await recorder.end(checkpoint.runId);
  assert.equal(writes.length, 2);
  assert.equal(writes.at(-1).checkpoint.paused, true);
});

test("une écriture refusée, une fin ou une déconnexion annulent la sortie du jeu", async () => {
  for (const problem of ["quota", "other-tab", "logout", "end", "resume"]) {
    const { recorder, enter, leave, exits, pending, logout } = exitFixture();
    await enter();
    const result = leave();
    await Promise.resolve();
    if (problem === "logout") logout();
    if (problem === "end") recorder.end(checkpoint.runId);
    if (problem === "resume") recorder.tick(checkpoint);
    if (problem === "quota") pending.reject(new Error("quota"));
    else pending.resolve(problem !== "other-tab");
    assert.equal(await result, false, problem);
    assert.deepEqual(exits, [], problem);
  }
});
