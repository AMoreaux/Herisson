import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadBook, note, positionVoice, species } from "./faune.js";

test("the seven entries retain the first encounter and 12 most recent notes", () => {
  const book = loadBook("");
  assert.equal(book.length, 7);
  assert.equal(species.length, 7);
  for (let i = 1; i <= 16; i++) note(book, { kind: 1, stamp: i, alt: 1865, metres: 12 });
  const restored = loadBook(JSON.stringify(book));
  assert.equal(restored[1].first.stamp, 1);
  assert.equal(restored[1].recent[0].stamp, 16);
  assert.equal(restored[1].recent.length, 12);
  assert.equal(restored[1].count, 16);
  assert.equal(restored[0], null);
});
test("corrupt local entries are discarded without dropping valid ones", () => {
  const book = loadBook("null");
  note(book, { kind: 4, stamp: 1700000000000, alt: 2500, metres: 158 });
  book[1] = { count: 100, first: null, recent: [null] };
  const restored = loadBook(JSON.stringify(book));
  assert.equal(restored[1], null);
  assert.equal(restored[4].count, 1);
});
test("listener-relative position changes sides and terrain filters the same voice", () => {
  const param = () => ({
    setTargetAtTime(next, time) {
      this.value = next;
      assert.equal(time, 4);
    },
  });
  const v = {
    pan: { positionX: param(), positionY: param(), positionZ: param() },
    filter: { frequency: param() },
    level: { gain: param() },
  };
  positionVoice(v, [1, 5, 12, 2, -7, true], 4);
  assert.equal(v.pan.positionX.value, 12);
  assert.equal(v.pan.positionZ.value, -7);
  const open = v.filter.frequency.value;
  positionVoice(v, [1, 5, 12, 2, -7, true], 4, true);
  assert.equal(v.level.gain.value, 1);
  v.recorded = true;
  positionVoice(v, [1, 5, 12, 2, -7, true], 4, true);
  assert.ok(v.level.gain.value > 0 && v.level.gain.value < .2);
  positionVoice(v, [1, 5, 12, 2, -7, true], 4);
  assert.equal(v.level.gain.value, 1);
  positionVoice(v, [1, 5, -12, 2, 7, false], 4);
  assert.equal(v.pan.positionX.value, -12);
  assert.equal(v.pan.positionZ.value, 7);
  assert.equal(v.pan.positionY.value, 2);
  assert.ok(v.filter.frequency.value < open && v.level.gain.value < 1);
});
test("all wildlife samples are local and credited", () => {
  const credits = readFileSync(new URL("./assets/CREDITS.md", import.meta.url), "utf8");
  for (const name of ["marmotte", "vache", "mouton"]) {
    const file = "faune/" + name + ".mp3";
    assert.ok(credits.includes(file));
    assert.ok(readFileSync(new URL("./assets/" + file, import.meta.url)).length > 5000);
  }
});
