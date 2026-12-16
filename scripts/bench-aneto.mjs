// Compare four rounds of individual reads with one shared simulation every six seconds.
// No accounts, network, Supabase or persistent files. Uses the real Rust binary.
import assert from "node:assert/strict";
import { races } from "../server/races.mjs";

const polling = process.argv.includes("--poll");
const start = 20000;
for (const count of [100, 1000]) {
  const rooms = new Map();
  let due = [],
    now = 0,
    reads = 0,
    frames = 0,
    deliveries = 0;
  const store = races(null, () => now, {
    load(id) {
      reads++;
      return structuredClone(rooms.get(id));
    },
    save(room, version) {
      rooms.set(room.id, { room: structuredClone(room), version: version + 1 });
      return true;
    },
    claim() {
      reads++;
      return structuredClone(due.splice(0, 16));
    },
    publish(batch) {
      for (const { shared, personal } of batch) {
        assert.equal(shared.rows.length, 10);
        assert.equal(shared.phase, "live");
        frames++;
        for (const { me } of Object.values(personal)) {
          assert.equal(me.state.time, (now - start) / 1000);
          deliveries++;
        }
      }
    },
  });
  try {
    for (let i = 0; i < count; i++) {
      const plan = {
        flasks: 2,
        gels: 6,
        climb: 56 + (i % 17),
        descent: 60 + (i % 11),
        poles: false,
        jacket: true,
        fuel: 50,
        refill: true,
      };
      const bib = i % 10;
      await store.request(
        {
          op: bib ? "join" : "create",
          id: [...rooms.keys()].at(-1),
          mode: i % 20 < 10 ? "strategie" : "realiste",
          consent: true,
          start,
          plan,
          name: "Runner " + bib,
        },
        String(bib),
        { vo2: 50 + (i % 9), climb: 3, descent: 3, endurance: 4 },
      );
    }
    const poll = async () => {
      for (const id of rooms.keys())
        for (let bib = 0; bib < 10; bib++) {
          const result = await store.request({ op: "read", id }, String(bib));
          assert.ok(result.me.state);
          deliveries++;
        }
    };
    now = start + Number(process.env.ELAPSED ?? 180) * 1000;
    const cold = performance.now();
    for (const id of rooms.keys()) await store.request({ op: "read", id }, "0");
    const coldMs = Math.round(performance.now() - cold);
    reads = 0;
    const begin = performance.now();
    for (let cycle = 0; cycle < 2; cycle++) {
      if (polling)
        for (let j = 0; j < 4; j++) {
          now += 1500;
          await poll();
        }
      else {
        now += 6000;
        due = [...rooms.values()];
        while (due.length) await store.tick();
      }
    }
    const wall = Math.round(performance.now() - begin);
    assert.equal(deliveries, count * (polling ? 8 : 2));
    console.log({
      mode: polling ? "poll" : "shared",
      count,
      coldMs,
      reads,
      frames,
      deliveries,
      wallMs: wall,
      perSixSecondsMs: wall / 2,
    });
  } finally {
    store.close();
  }
}
