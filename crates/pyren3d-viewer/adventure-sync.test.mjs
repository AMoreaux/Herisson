import test from "node:test";
import assert from "node:assert/strict";
import {
  SaveReplica,
  confirmReplacement,
  exchange,
  lockSave,
  saveKey,
  startAdventure,
  summary,
  visitor,
} from "./adventure-sync.js";
import { offlineOwner, requireAccount } from "./access.js";
import { useClientForTests } from "./auth.js";
import { SUPABASE_URL } from "./project.js";

function memory() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}
const character = (x, drops = 50) =>
  '{"format":2,"avatar":{"name":"Éloïse"},"simulation":{"seed":18446744073709551615},' +
  '"runner":{"x":' +
  x +
  ',"y":54},"journey":{"drops":' +
  drops +
  '},"stats":{"time":4200}}';

function server() {
  let row = { revision: 0 };
  return async (request) => {
    if (request.p_revision == null) return row;
    if (request.p_write === row.write) return row;
    if (
      request.p_revision !== row.revision ||
      (row.revision && !request.p_replace && row.id !== request.p_adventure)
    )
      return { ...row, conflict: true };
    return (row = {
      revision: row.revision + 1,
      id: request.p_adventure,
      payload: request.p_payload,
      write: request.p_write,
    });
  };
}

test("legacy visitor slots remain recoverable but cannot open a playable save", () => {
  const storage = memory();
  storage.setItem(saveKey(visitor), character(25));
  assert.throws(() => new SaveReplica(visitor, storage, server()), /session/);
  assert.match(summary(storage.getItem(saveKey(visitor))), /Éloïse.*Est 25 m.*1 h 10 min.*50 gouttes/);
});

test("les copies se comparent avec le lieu, l’altitude et la progression de la sortie", () => {
  const save = {
    saved_s: 1798196400,
    runner: { x: 345, y: 765 },
    simulation: { clock_s: 3840, last: { h: 2186.7, d: 4534 } },
    pending_m: 2,
    book: { shelter: "refuge:a", inside: ["lac:b"] },
    journey: { stamps: { "refuge:a": { name: "La Rencluse" }, "lac:b": { name: "Lac Bleu" } }, drops: 312 },
    gps: [[[345, 765], [123, 546]], "Pic d’Aneto"],
  };
  const text = () => summary(JSON.stringify(save), "2020-01-01");
  assert.ok(text().includes(new Date(save.saved_s * 1000).toLocaleString("fr-FR")));
  assert.match(text(), /La Rencluse · Altitude 2\s187 m · 4,54 km · 1 h 04 min · 312 gouttes/);
  save.book.shelter = null;
  assert.match(text(), /Lac Bleu/);
  save.book.inside = [];
  assert.match(text(), /Vers Pic d’Aneto/);
  save.gps = null;
  save.journey.last_hut = "refuge:a";
  assert.match(text(), /Dernier refuge · La Rencluse/);
  save.simulation = {};
  save.stats = { distance: 620, history: [[615, 1540]] };
  assert.match(text(), /Altitude 1\s540 m · 0,62 km/);
});

test("checkpoint bytes and full-width seeds survive first publication, resume and clean fast-forward", async () => {
  const request = server();
  const a = new SaveReplica("one", memory(), request);
  const b = new SaveReplica("one", memory(), request);
  assert.equal((await a.inspect()).kind, "empty");
  a.storage.setItem(a.key, character(1));
  assert.equal(await a.push(), "Synchronisé");
  assert.equal(await a.push(), "Synchronisé");
  assert.equal((await request({})).revision, 1);
  const initial = await b.inspect();
  assert.equal(initial.kind, "remote");
  await b.useRemote(initial.row);
  assert.equal(b.read(), character(1));
  a.storage.setItem(a.key, character(3));
  await a.push();
  const next = await b.inspect();
  assert.equal(next.kind, "remote");
  assert.equal(b.read(), character(1));
  await b.useRemote(next.row);
  assert.equal(b.read(), character(3));
  assert.equal((await b.inspect()).kind, "same");
});

test("rewriting only the checkpoint time neither uploads nor blocks a clean device switch", async () => {
  const request = server();
  const a = new SaveReplica("one", memory(), request);
  const b = new SaveReplica("one", memory(), request);
  const at = (x, t) => character(x).replace('"format":2,', '"format":2,"rules":1,"trip_id":"abc","saved_s":' + t + ',');
  a.storage.setItem(a.key, at(1, 100));
  await a.push();
  await b.useRemote((await b.inspect()).row);
  a.storage.setItem(a.key, at(1, 200));
  assert.equal(await a.push(), "Synchronisé");
  assert.equal((await request({})).revision, 1);
  b.storage.setItem(b.key, at(3, 150));
  await b.push();
  assert.equal((await new SaveReplica("one", a.storage, request).inspect()).kind, "remote");
  // Even a one-bit difference in an integer beyond JS precision still matters.
  a.storage.setItem(a.key, at(1, 200).replace("18446744073709551615", "18446744073709551614"));
  assert.equal((await a.inspect()).kind, "conflict");
});

test("later writes and device clocks cannot resolve a divergence without an explicit decision", async () => {
  const request = server();
  const a = new SaveReplica("one", memory(), request);
  const b = new SaveReplica("one", memory(), request);
  a.storage.setItem(a.key, character(1));
  await a.push();
  await b.useRemote((await b.inspect()).row);
  b.storage.setItem(b.key, character(4));
  a.storage.setItem(a.key, character(3));
  await a.push();
  assert.equal(await b.push(), "Conflit à résoudre");
  const result = await b.inspect();
  assert.equal(result.kind, "conflict");
  assert.equal(b.read(), character(4));
  assert.equal(result.row.payload, character(3));
  a.storage.setItem(a.key, character(6));
  await a.push();
  assert.equal(await b.push(result.row), "Conflit à résoudre");
  assert.equal((await request({})).payload, character(6));
  assert.equal(await b.push((await b.inspect()).row), "Synchronisé");
  assert.equal((await request({})).payload, character(4));
});

test("lost response after a purchase survives reload and another offline checkpoint exactly once", async () => {
  const request = server(),
    storage = memory();
  const a = new SaveReplica("one", storage, async (fields) => {
    await request(fields);
    throw Error("offline");
  });
  storage.setItem(a.key, character(2, 20));
  await assert.rejects(a.push(), /offline/);
  storage.setItem(a.key, character(3, 20));
  const b = new SaveReplica("one", storage, request);
  assert.equal((await b.inspect()).kind, "local");
  assert.equal(b.receipt.revision, 1);
  assert.equal(await b.push(), "Synchronisé");
  assert.equal((await request({})).revision, 2);
  assert.equal((await request({})).payload, character(3, 20));
});

test("a new position saved while verifying a receipt still needs uploading", async () => {
  const replica = new SaveReplica("one", memory(), server());
  replica.storage.setItem(replica.key, character(1));
  const reading = replica.inspect({ revision: 1, id: "slot", write: "old", payload: character(1) });
  replica.storage.setItem(replica.key, character(2));
  assert.equal((await reading).kind, "local");
});

test("a newer local save during upload never shows as synchronized", async () => {
  const request = server(),
    storage = memory();
  const replica = new SaveReplica("one", storage, async (fields) => {
    storage.setItem(saveKey("one"), character(2));
    return request(fields);
  });
  storage.setItem(replica.key, character(1));
  assert.equal(await replica.push(), "Enregistré sur cet appareil");
  assert.equal(replica.read(), character(2));
  assert.equal((await request({})).payload, character(1));
});

test("each cancellation preserves the character, a successful restart fences stale devices", async () => {
  for (const [responses, expected] of [
    [[""], false],
    [["next", ""], false],
    [["next", "replace"], true],
  ]) {
    assert.equal(
      await confirmReplacement("Éloïse", async (_title, lines) => {
        assert.ok(lines.includes("Éloïse"));
        return responses.shift();
      }),
      expected,
    );
    assert.deepEqual(responses, []);
  }
  const request = server();
  const a = new SaveReplica("one", memory(), request);
  const b = new SaveReplica("one", memory(), request);
  await a.replace(character(1), {});
  await b.useRemote((await b.inspect()).row);
  b.storage.setItem(b.key, character(3));
  await a.replace(character(0, 0), a.receipt);
  assert.equal(await b.push(), "Conflit à résoudre");
  assert.equal((await b.inspect()).kind, "replaced");
  await assert.rejects(b.replace(character(8), b.receipt), /changé/);
  assert.equal(a.read(), character(0, 0));
  assert.equal(b.read(), character(3));
  assert.equal((await request({})).payload, character(0, 0));
});

test("sign-out invalidates an in-flight reply and missing local space preserves the last checkpoint", async () => {
  let active = true;
  const storage = memory(),
    request = server();
  const a = new SaveReplica(
    "one",
    storage,
    (fields) => {
      active = false;
      return request(fields);
    },
    () => active,
  );
  storage.setItem(a.key, character(3));
  storage.setItem(saveKey("two"), character(4));
  await assert.rejects(a.replace(character(0), {}), /session/);
  assert.equal(storage.getItem(a.key), character(3));
  assert.equal(storage.getItem(saveKey("two")), character(4));
  active = true;
  storage.setItem = () => {
    throw Error("QuotaExceededError");
  };
  await assert.rejects(a.useRemote(await request({})), /QuotaExceededError/);
  assert.equal(a.read(), character(3));
});

test("offline boot requires the exact last verified sports account, and no mismatched token is sent", async () => {
  const storage = memory();
  const user = { id: "one", identities: [{ id: "sport", provider: "custom:coros", user_id: "one" }] };
  const key = "sb-" + new URL(SUPABASE_URL).hostname.split(".")[0] + "-auth-token";
  storage.setItem("pyren3d.aventure.last-account", "one");
  assert.equal(offlineOwner(storage), undefined);
  const session = { user, access_token: "mock" };
  storage.setItem(key, JSON.stringify(session));
  assert.equal(offlineOwner(storage), "one");
  storage.setItem("pyren3d.aventure.last-account", "two");
  assert.equal(offlineOwner(storage), undefined);
  const auth = { getSession: async () => ({ data: { session } }) };
  const signal = new AbortController().signal;
  for (const id of ["two", visitor])
    await assert.rejects(
      exchange(id, {}, signal, auth, () => assert.fail("unexpected request")),
      /session/,
    );
  const empty = await exchange("one", { p_owner: "two" }, signal, auth, async (_, options) => {
    assert.equal(JSON.parse(options.body).p_owner, "one");
    assert.equal(options.cache, "no-store");
    return Response.json({ revision: 0 });
  });
  assert.equal(empty.revision, 0);
});

test("another tab cannot open the same writable simulator until release", async () => {
  const held = new Set();
  const locks = {
    async request(key, options, run) {
      assert.equal(options.ifAvailable, true);
      if (held.has(key)) return run(null);
      held.add(key);
      await run({});
      held.delete(key);
    },
  };
  const release = await lockSave("one", locks);
  await assert.rejects(lockSave("one", locks), /autre onglet/);
  const other = await lockSave("two", locks);
  other();
  release();
  await Promise.resolve();
  (await lockSave("one", locks))();
});

test("Back during avatar creation cancels the dialog and releases the save lock", async t => {
  let valid = true, released = false;
  const locks = {
    async request(key, options, hold) {
      await hold({});
      released = true;
    },
  };
  const globals = {
    window: new EventTarget(),
    document: {
      getElementById: () => ({ replaceChildren() {}, toggleAttribute() {} }),
      body: { dataset: { account: visitor }, hasAttribute: () => false, classList: { add() {} } },
    },
    fetch: async () => Response.json({ revision: 0 }),
    navigator: { locks, onLine: true },
    localStorage: memory(),
    location: new URL("https://game.example/#aventure"),
  };
  for (const [name, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
    Object.defineProperty(globalThis, name, { value, configurable: true });
  }
  await assert.rejects(startAdventure(() => assert.fail("guest avatar")), /session/);
  const user = { id: "alice", identities: [{ provider: "custom:strava", user_id: "alice", id: "42" }] };
  useClientForTests({ auth: {
    getSession: async () => ({ data: { session: { user, access_token: "game" } } }),
    getUser: async () => ({ data: { user } }),
    onAuthStateChange() {},
  } });
  t.after(() => useClientForTests(null));
  assert.equal(await requireAccount(), true);
  assert.equal(document.body.dataset.account, user.id);
  const session = await startAdventure(signal => {
    valid = false;
    window.dispatchEvent(new Event("hashchange"));
    assert.equal(signal.aborted, true);
    return null;
  }, () => valid);
  assert.equal(session, null);
  assert.equal(released, true);
  assert.equal(localStorage.getItem(saveKey(user.id)), null);
});

test("le plan privé et les étapes validées suivent la sauvegarde sans écraser un changement concurrent", async () => {
  const request = server();
  const a = new SaveReplica("one", memory(), request);
  const b = new SaveReplica("one", memory(), request);
  const planned = { metres: 500, up: 40, seconds: 150, form: { glycogenG: 300, legsPct: 7, balanceMl: -100 } };
  const snapshot = completed => {
    const plan = {
      ids: ["refuge:a", "lac:b", "refuge:a"], completed,
      origin: { metres: completed * 600, up: completed * 35, active_s: completed * 520, interruptions: 0 },
      comparisons: [0, 1, 2].map(i => ({
        planned, direct: false, actual: i < completed ? { ...planned, metres: 600, up: 35, seconds: 160 } : null,
        interrupted: false,
      })),
    };
    return character(7).replace('"stats":', '"book":' + JSON.stringify({ plan }) + ',"stats":');
  };
  a.storage.setItem(a.key, snapshot(0));
  await a.push();
  await b.useRemote((await b.inspect()).row);
  assert.equal(b.read(), snapshot(0));
  a.storage.setItem(a.key, snapshot(1));
  await a.push();
  b.storage.setItem(b.key, character(7));
  assert.equal(await b.push(), "Conflit à résoudre");
  const remote = (await b.inspect()).row;
  assert.equal(remote.payload, snapshot(1));
  await b.useRemote(remote);
  assert.equal(b.read(), snapshot(1));
});

test("a compact receipt confirms only the exact submitted bytes, even after a lost reply", async () => {
  const user = { id: "one", identities: [{ id: "sport", provider: "custom:coros", user_id: "one" }] };
  const auth = { getSession: async () => ({ data: { session: { user, access_token: "mock" } } }) };
  const storage = memory(), signal = new AbortController().signal;
  const raw = character(1), newer = character(2);
  storage.setItem(saveKey("one"), raw);
  let snapshot, mode = "lost";
  const send = async (url, options) => {
    const fields = JSON.parse(options.body);
    if (!fields.p_write) {
      assert.ok(url.endsWith("/adventure_sync"));
      return Response.json(snapshot);
    }
    assert.ok(url.endsWith("/adventure_save"));
    const { p_write: write, p_adventure: id, p_payload: payload } = fields;
    snapshot = { id, write, payload, revision: fields.p_revision + 1, conflict: false };
    if (mode === "lost") {
      storage.setItem(saveKey("one"), newer);
      throw new TypeError("disconnected");
    }
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
    const payloadSha256 = mode === "corrupt" ? "0".repeat(64) : Buffer.from(hash).toString("hex");
    return Response.json({ ...snapshot, payload: undefined, payloadSha256 });
  };
  const open = () => new SaveReplica("one", storage, fields =>
    exchange("one", { ...fields, p_session: "session" }, signal, auth, send));
  await assert.rejects(open().push(), /disconnected/);
  const resumed = open();
  assert.equal((await resumed.inspect()).kind, "local");
  assert.equal(resumed.read(), newer);
  mode = "corrupt";
  await assert.rejects(resumed.push(), /non confirmé/);
  assert.equal(resumed.receipt.revision, 1);
  const pending = resumed.receipt.pending.write;
  mode = "ok";
  assert.equal(await resumed.push(), "Synchronisé");
  assert.equal(snapshot.write, pending);
  assert.equal(resumed.receipt.revision, 2);
  assert.equal((await open().inspect()).kind, "same");
});

test("only a missing save RPC falls back to the original protocol", async () => {
  const user = { id: "one", identities: [{ id: "sport", provider: "custom:coros", user_id: "one" }] };
  const auth = { getSession: async () => ({ data: { session: { user, access_token: "mock" } } }) };
  const fields = { p_session: "session", p_write: "write", p_adventure: "id", p_payload: character(1), p_revision: 1 };
  const call = (send) => exchange("one", fields, new AbortController().signal, auth, send);
  const conflict = { revision: 3, conflict: true, payload: character(8), write: "other", id: "id" };
  const urls = [];
  assert.deepEqual(await call(async url => {
    urls.push(url.split("/").pop());
    return urls.length === 1 ? Response.json({ code: "PGRST202" }, { status: 404 }) : Response.json(conflict);
  }), conflict);
  assert.deepEqual(urls, ["adventure_save", "adventure_sync"]);
  let calls = 0;
  await assert.rejects(call(async () => {
    calls++;
    return Response.json({ code: "42501" }, { status: 403 });
  }));
  assert.equal(calls, 1);
});
