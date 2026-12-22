import test from "node:test";
import assert from "node:assert/strict";
import { raceStream, newer, refreshDelay } from "./race-stream.js";
import { liveAt } from "./broadcast.js";

test("private broadcast follows the current bib, catches reconnects and ignores departed rooms", () => {
  const channels = [],
    received = [];
  let refresh = 0;
  const stream = raceStream(
    {
      channel(topic, options) {
        assert.equal(options.config.private, true);
        const c = {
          topic,
          on(kind, filter, fn) {
            assert.equal(kind, "broadcast");
            assert.equal(filter.event, "frame");
            this.frame = fn;
            return this;
          },
          subscribe(fn) {
            this.state = fn;
          },
        };
        channels.push(c);
        return c;
      },
      async removeChannel(c) {
        c.closed = true;
      },
    },
    (v) => received.push(v),
    () => refresh++,
    () => {},
  );
  const first = { id: "one", phase: "waiting", stream: "aneto:one", rows: [{ bib: 1 }] };
  stream.follow(first);
  const a = channels[0];
  a.state("SUBSCRIBED");
  a.frame({ payload: first });
  assert.equal(received[0].rows[0].me, false);
  const race = { ...first, stream: "aneto:one:key", phase: "live", me: { revision: 1 }, bib: 1 };
  stream.follow(race);
  stream.follow(race);
  assert.equal(a.closed, true);
  assert.equal(channels.length, 2);
  a.frame({ payload: first });
  const b = channels[1];
  b.state("SUBSCRIBED");
  b.frame({ payload: { ...race, id: "other" } });
  b.frame({ payload: first });
  b.frame({ payload: race });
  assert.equal(received.length, 2);
  assert.equal(received[1].rows[0].me, true);
  b.state("CHANNEL_ERROR");
  assert.equal(stream.connected(), false);
  b.state("SUBSCRIBED");
  assert.equal(stream.connected(), true);
  b.frame({ payload: { id: "one", refresh: true } });
  assert.equal(refresh, 4);
  stream.follow({ ...race, phase: "finished" });
  assert.equal(b.closed, true);
  assert.equal(stream.connected(), false);
});

test("late replies cannot undo a decision and a silent socket triggers HTTP recovery", () => {
  const current = { id: "a", now: 5000, version: 4, phase: "live" };
  assert.equal(newer(current, { ...current, now: 6000, version: 3 }), false);
  assert.equal(newer(current, { ...current, now: 4000 }), false);
  assert.equal(newer(current, { ...current, version: 5 }), true);
  assert.equal(refreshDelay(current, true, false, 0), 10000);
  assert.equal(refreshDelay(current, false, false, 0), 6000);
  assert.equal(refreshDelay(current, true, false, 4500), 5500);
  assert.equal(refreshDelay({ ...current, phase: "waiting", start: 7000 }, true, false, 500), 1500);
});

test("live movement continues between frames, freezes on outage and waits for official arrival", () => {
  const row = { m: 500, status: "running", speed: 7.2 };
  assert.deepEqual(liveAt(row, 6000), { m: 512, speed: 7.2 });
  assert.deepEqual(liveAt(row, 60000), { m: 520, speed: 0 });
  assert.ok(liveAt({ ...row, m: 10701 }, 6000).m < 10702);
  assert.deepEqual(liveAt({ ...row, status: "finished", m: 10702 }, 4000), { m: 10702, speed: 0 });
});

test("fast races bound refresh traffic and still start on wall time", () => {
  const r = { timeScale: 60, start: 20000, now: 10000, phase: "waiting" };
  assert.equal(refreshDelay(r, true, false, 500), 9500);
  r.phase = "live";
  assert.equal(refreshDelay(r, true, false, 0), 2000);
  assert.equal(refreshDelay(r, false, false, 0), 2000);
});
