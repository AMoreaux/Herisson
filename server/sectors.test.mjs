import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sectors, splitCourse } from "./sectors.mjs";
import { races } from "./races.mjs";
import { courses } from "../crates/pyren3d-viewer/race-catalog.js";

test("sector boundaries follow changes of slope, respect the cap and skip little bumps", () => {
  for (const [id, course] of Object.entries(courses)) {
    const parts = sectors[id];
    assert.equal(parts[0].start, 0);
    assert.equal(parts.at(-1).end, course.m);
    assert.ok(parts.some((s) => s.start === course.summit));
    assert.ok(parts.length <= Math.floor(course.m / 2500));
    parts.forEach((s, i) => {
      if (i) assert.equal(s.start, parts[i - 1].end);
      assert.ok(s.end - s.start >= 800);
    });
  }
  assert.ok(sectors.aneto.at(-1).grade < 0);
  assert.ok(sectors.paderna.at(-1).grade > 0);
  const mild = Array.from({ length: 10001 }, (_, i) => 2000 + Math.sin(i) * 4);
  assert.equal(splitCourse({ m: 10000, summit: 0 }, mild).length, 1);
  const varied = mild.map((_, i) => Math.abs((i % 2000) - 1000));
  assert.equal(splitCourse({ m: 10000, summit: 4000 }, varied).length, 4);
});

const efforts = sectors.aneto.map((s, i) => ({ m: s.start, pace: [62, 71, 56, 83][i] }));
const events = [
  [0, "polesOn"],
  [50, "eat"],
  [100, "drink"],
  [220, "polesOff"],
  [450, "jacketOn"],
  [950, "jacketOff"],
  [3500, "drink"],
  [3500, "polesOn"],
  [6500, "polesOff"],
].map(([m, kind]) => ({ m, kind }));
const plan = {
  flasks: 2,
  gels: 6,
  fuel: 50,
  drink: 15,
  refill: true,
  poles: true,
  jacket: true,
  timeline: { efforts, events },
};
const create = {
  op: "create",
  name: "Anna",
  mode: "strategie",
  route: "aneto",
  weather: "storm",
  start: 20000,
  plan,
};

test("a timeline is bound to the official sectors, kit, checkpoint and stock", async (t) => {
  const store = races(":memory:", () => 0);
  t.after(() => store.close());
  const attempt = (timeline, changes = {}) =>
    store.request({ ...create, plan: { ...plan, ...changes, timeline } }, "a");
  for (const forged of [
    [],
    [...efforts, { m: 9600, pace: 80 }],
    [{ m: 0, pace: 96 }, ...efforts.slice(1)],
    [{ m: 1, pace: 60 }, ...efforts.slice(1)],
  ])
    await assert.rejects(attempt({ efforts: forged, events }));
  for (const invalid of [
    [{ m: 10, kind: "unknown" }],
    [{ m: 10702, kind: "eat" }],
    [events[1], events[1]],
    events.toReversed(),
    Array(65).fill(events[0]),
  ])
    await assert.rejects(attempt({ efforts, events: invalid }));
  await assert.rejects(attempt(plan.timeline, { poles: false }), /bâtons/);
  await assert.rejects(attempt(plan.timeline, { jacket: false }), /veste/);
  await assert.rejects(attempt(plan.timeline, { gels: 0 }), /gels/);
  const drinks = [100, 200, 300, 400, 3500].map((m) => ({ m, kind: "drink" }));
  await assert.rejects(attempt({ efforts, events: drinks }, { flasks: 1, refill: false }), /Eau/);
  await attempt({ efforts, events: drinks }, { flasks: 1, refill: true });
});

test("distance events run once, survive a restart and coexist with live decisions", async (t) => {
  let now = 0;
  const dir = mkdtempSync(join(tmpdir(), "timeline-"));
  const file = join(dir, "races.db");
  let store = races(file, () => now);
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const { id, me } = await store.request(create, "a");
  assert.deepEqual([me.plan.drink, me.plan.fuel, me.plan.layers], [0, 0, false]);
  await store.request({ id, op: "join", name: "Ben", plan: { ...plan, refill: false } }, "b");
  async function at(sec) {
    now = create.start + sec * 1000;
    return (await store.request({ id, op: "read" }, "a")).me.state;
  }
  const first = await at(130);
  assert.equal(first.poles, true);
  assert.equal(first.drunk, 150);
  assert.equal(first.eaten, 25);
  assert.deepEqual(await at(130), first);
  const override = await store.request({ id, op: "act", action: "pace", value: 64, revision: 0 }, "a");
  assert.equal(override.me.state.pace, 64);
  assert.equal((await at(300)).poles, false);
  const jacket = await at(700);
  assert.equal(jacket.wearing, true);
  assert.equal(jacket.pace, 64);
  const spectator = await store.request({ id, op: "read" }, "c");
  assert.doesNotMatch(JSON.stringify(spectator), /timeline|efforts|nextEvent|polesOn/);
  store.close();
  store = races(file, () => now);
  assert.deepEqual(await at(700), jacket);
  const mid = await at(7200);
  assert.equal(mid.pace, 71);
  assert.equal(mid.wearing, false);
  assert.equal(mid.drunk, 300);
  assert.ok(mid.stop > 0);
  const final = await at(43200);
  assert.equal(final.status, "finished");
  assert.equal(final.nextEvent, events.length);
  assert.equal(final.pace, 83);
  assert.equal(final.eaten, 25);
  assert.equal(final.drunk, 300);
  assert.equal(final.missed, 0);
  const recap = await store.request({ id, op: "read" }, "b");
  assert.equal(recap.me.state.stop, 0);
  assert.deepEqual(recap.rows.find((x) => x.me).tactics.efforts, [62, 71, 56, 83]);
});

test("race stock is checked per food, layer and checkpoint by the server", async (t) => {
  const store = races(":memory:", () => 0);
  t.after(() => store.close());
  const createWith = (opts, events = []) =>
    store.request({ ...create, plan: { ...plan, ...opts, timeline: { efforts, events } } }, "a");
  for (const kind of ["bar", "puree", "glovesOn", "lampOff", "fleeceOn"]) {
    await assert.rejects(createWith({}, [{ kind, m: 2 }]), /sac/);
  }
  for (const options of [
    { bars: -1 },
    { purees: 1.5 },
    { cup: "on" },
    { lamp: 1 },
    { rest: 60 },
    { hybrid: 0 },
  ])
    await assert.rejects(createWith(options));
  await assert.rejects(
    createWith(
      { bars: 1 },
      [1, 2].map((m) => ({ m, kind: "bar" })),
    ),
    /barres/,
  );
  await assert.rejects(
    store.request({ ...create, route: "paderna", plan: { ...plan, banana: true } }, "a"),
    /banane/,
  );
  const split = await createWith({ hybrid: true, bars: 1 }, [
    { m: 0, kind: "drink" },
    { m: 20, kind: "bar" },
  ]);
  assert.equal(split.me.plan.drink, 15);
  assert.equal(split.me.plan.fuel, 50);
});

test("wearables, food and station choices use private stock, seconds and live overrides", async (t) => {
  let now = 0;
  const store = races(":memory:", () => now);
  t.after(() => store.close());
  const timeline = {
    efforts,
    events: ["lampOn", "fleeceOn", "glovesOn", "puree", "drink", "bar"].map((kind, i) => ({
      kind,
      m: i === 5 ? 450 : 0,
    })),
  };
  const bag = {
    ...plan,
    jacket: false,
    bars: 1,
    purees: 1,
    gloves: true,
    fleece: true,
    lamp: true,
    banana: true,
    cup: true,
    timeline,
  };
  const { id } = await store.request({ ...create, plan: bag }, "a");
  await store.request({ id, op: "join", name: "Ben", plan }, "b");
  const read = async (sec) => {
    now = create.start + 1000 * sec;
    return (await store.request({ op: "read", id }, "a")).me.state;
  };
  const act = async (action, revision, value = 1) =>
    (await store.request({ id, op: "act", action, revision, value }, "a")).me.state;
  const initial = await read(90);
  assert.deepEqual(
    [initial.fleece, initial.gloves, initial.wearing, initial.lamp, initial.dark],
    [true, true, false, true, true],
  );
  assert.deepEqual([initial.bars, initial.purees, initial.eaten, initial.water], [1, 0, 15, 850]);
  await assert.rejects(act("puree", 0));
  await assert.rejects(act("jacket", 0));
  assert.equal((await act("bar", 0)).bars, 0);
  await read(93);
  assert.equal((await act("rest", 1)).rest, true);
  await read(95);
  assert.equal((await act("lamp", 2)).lamp, false);
  const finish = await read(43200);
  assert.equal(finish.missed, 1);
  assert.equal(finish.eaten, 65);
  assert.equal(finish.drunk, 350);
  assert.equal(finish.water, 1000);
  assert.equal(finish.stop, 180);
  assert.equal(finish.status, "finished");
});

test("an illuminated night descent uses the normal terrain limit", async (t) => {
  let now = 0;
  const store = races(":memory:", () => now);
  t.after(() => store.close());
  const bag = { ...plan, lamp: true, timeline: { efforts, events: [] } };
  const { id } = await store.request({ ...create, plan: bag }, "a");
  await store.request(
    {
      id,
      op: "join",
      name: "Ben",
      plan: { ...bag, timeline: { efforts, events: [{ m: 0, kind: "lampOn" }] } },
    },
    "b",
  );
  now = create.start + 43200000;
  const result = await store.request({ id, op: "read" }, "a");
  assert.ok(result.rows.find((row) => !row.me).time < result.me.state.time);
});
