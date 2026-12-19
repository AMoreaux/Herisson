import test from "node:test";
import assert from "node:assert/strict";
import { tracking } from "./adventure-verified.js";

function fixture() {
  let owner = "account",
    active = false;
  const frame = { avatar: "runner", position: [0, 0], line: "parking:way/1530149422" };
  const messages = [],
    calls = [],
    orders = [];
  let lose = false;
  const request = async (body) => {
    calls.push(body);
    if (lose) {
      lose = false;
      throw new TypeError("lost reply");
    }
    assert.equal(body.owner, "account");
    return {
      revision: body.op === "read" ? 0 : body.revision + 1,
      display: body.op === "read" ? null : { position: [0, 0], seconds: 1 },
    };
  };
  const command = (op, { command, avatar }) => {
    assert.equal(op, "verification");
    assert.equal(avatar, "runner");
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
    identity: () => owner,
  });
  return {
    t,
    frame,
    calls,
    orders,
    messages,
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

test("la création signale l’approche accessible et la météo absente avant le départ", async () => {
  const { departureInfo } = await import("./adventure-avatar.js");
  const paths = {
    near: { open: true, distance: 1500, night: true, known: false },
    parking: { open: false, reason: "Passage fermé." },
  };
  assert.match(departureInfo(paths, false), /autre départ/);
  assert.match(departureInfo(paths, true), /Nuit · Météo partielle/);
  assert.match(departureInfo(null, true), /Chargement/);
});
