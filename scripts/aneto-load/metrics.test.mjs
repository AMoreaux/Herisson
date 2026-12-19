import test from "node:test";
import assert from "node:assert/strict";
import { samples, screen, verifyClaims, levels } from "./metrics.mjs";

test("nearest-rank p95 includes slow calls and never treats an empty run as passing", () => {
  assert.deepEqual(samples([900, ...Array(19).fill(10)], 500), { count: 20, p95: 10, max: 900, pass: true });
  assert.equal(samples([500], 500).pass, false);
  assert.throws(() => samples([], 500));
  assert.throws(() => samples([-1]));
});

test("each room must be claimed exactly once, with at most sixteen per batch", () => {
  verifyClaims(["a", "b"], [["b"], ["a"], []]);
  assert.throws(() => verifyClaims(["a", "b"], [["a"], ["a"]]));
  assert.throws(() => verifyClaims(["a", "b"], [["a"]]));
  const ids = Array.from({ length: 17 }, (_, i) => String(i));
  assert.throws(() => verifyClaims(ids, [ids]));
});

test("an earlier frame, another bib or a leak cannot satisfy a screen", () => {
  const view = screen("a", 1);
  const event = { id: "a", now: 100, phase: "live", rows: [{ bib: 1 }], version: 3 };
  const privateFrame = { ...event, me: { revision: 1, state: { pace: 65 } }, bib: 1 };
  view.receive(privateFrame, 141);
  view.receive({ ...privateFrame, version: 2, now: 110 }, 150);
  assert.equal(view.age(100, 3, 1), 41);
  assert.equal(view.age(101, 3, 1), undefined);
  assert.equal(view.age(100, 4, 2), undefined);
  assert.throws(() => view.age(100, 3, 2));
  assert.throws(() => view.receive({ ...privateFrame, bib: 2 }, 160));
  assert.throws(() => view.receive(event, 150));
  const guest = screen("a");
  assert.throws(() => guest.receive(privateFrame, 150));
  assert.throws(() => guest.receive({ ...event, personal: {} }, 150));
  assert.throws(() => guest.receive({ ...event, id: "b" }, 150));
  guest.receive(event, 150);
  assert.equal(guest.age(100, 3, 1), 50);
});

test("load grows within the capacity of a bounded number of hosts", () => {
  assert.deepEqual(levels("1,8,17"), [1,8,17]);
  for (const spec of ["", "1.5", "1,1", "2,1", "1,33", "0", "1,foo"])
    assert.throws(() => levels(spec));
});
