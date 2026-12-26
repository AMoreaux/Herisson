import { test } from "node:test";
import assert from "node:assert/strict";
import { courses, start, altitude, advance, retreat, preview, forecast, rest } from "./sports/alpine-engine.js";

// A/B are the fast pace, a/b the regular pace, r a food stop. Check that
// the quoted costs match what actually happens, including the descent.
function play(course, actions) {
  let s = start(course);
  for (const action of actions) {
    assert.equal(s.status, "playing");
    if (action === "r") {
      s = rest(s);
      continue;
    }
    const fast = action === action.toUpperCase();
    const side = action.toLowerCase() === "a" ? 0 : 1;
    const before = structuredClone(s);
    const p = preview(s, side, fast);
    const after = advance(s, side, fast);
    assert.deepEqual(s, before);
    assert.equal(after.elapsed, s.elapsed + p.time);
    assert.equal(after.reserve, Math.max(0, s.reserve - p.cost));
    s = after;
  }
  return s;
}

for (const [i, actions] of ["aaaaaraaraaa", "BBBBBbrBAraB", "AAABBbrBBrAA"].entries()) {
  test(courses[i].name + " can be climbed and descended within the weather window", () => {
    const s = play(courses[i], actions);
    assert.equal(s.status, "won");
    assert.equal(s.station, 0);
    assert.equal(s.ascent.length, 5);
    assert.equal(s.descent.length, 5);
    assert.equal(altitude(s,5) - altitude(s), 605);
    assert.ok(s.elapsed <= courses[i].window);
    assert.equal(advance(s,0), s);
    assert.equal(rest(s), s);
    assert.equal(retreat(s), s);
  });
}

test("turning back requires the entire return journey and never grants a summit", () => {
  const camp = start();
  assert.equal(retreat(camp), camp);
  const s = retreat(play(courses[0], "ab"));
  assert.equal(s.down, true);
  assert.equal(retreat(s), s);
  assert.equal(preview(s,1).known, true);
  assert.equal(preview(s,0).known, false);
  const halfway = advance(s,1);
  assert.equal(halfway.status, "playing");
  assert.equal(advance(halfway,0).status, "retreated");
});

test("weather applies on departure, slowing exposed terrain only", () => {
  const s = { ...start(), station: 2, elapsed: 69 };
  const later = { ...s, elapsed: 70 };
  assert.deepEqual(forecast(s), { sky:"clear", next:[70,"wind"] });
  assert.equal(forecast(later).sky, "wind");
  assert.deepEqual(preview(s,0),preview(later,0));
  assert.equal(preview(later,1).time,preview(s,1).time+7);
  assert.equal(preview(later,1).cost,preview(s,1).cost+4);
  const snow = { ...s, elapsed: 200 };
  assert.equal(preview(snow,0).time,preview(s,0).time+4);
  assert.equal(preview(snow,0).cost,preview(s,0).cost+2);
  assert.equal(preview(snow,0).gear, "Crampons · piolet · corde");
});

test("reusing gear saves time and keeping up a faster pace costs reserves", () => {
  const s = advance(start(),0);
  assert.equal(preview(s,1).change,0);
  assert.equal(preview(s,0).change,3);
  assert.ok(preview(s,1,true).time < preview(s,1).time);
  assert.equal(preview(s,0,true).cost, preview(s,0).cost + 4);
  assert.equal(advance(s, -1), s);
});

test("breaks are finite, consume time and cannot overfill reserves", () => {
  const camp = start();
  assert.equal(rest(camp), camp);
  const s = rest(advance(camp,0));
  assert.equal(s.elapsed,44);
  assert.equal(s.reserve,100);
  const depleted = rest(advance(s,1));
  assert.equal(depleted.breaks,0);
  const tired = advance(depleted,0);
  assert.equal(rest(tired),tired);
});

test("the last step to the refuge still needs enough energy and time", () => {
  const s = retreat(advance(start(),0));
  const { cost, time } = preview(s,0);
  const exact = { ...s, elapsed: s.course.window-time, reserve:cost };
  assert.equal(advance(exact,0).status, "retreated");
  assert.equal(advance({...exact,reserve: cost-1},0).status, "spent");
  assert.equal(advance({...exact,elapsed:exact.elapsed+1},0).status, "late");
  assert.equal(advance({...start(),reserve:8},0).status,"spent");
});
