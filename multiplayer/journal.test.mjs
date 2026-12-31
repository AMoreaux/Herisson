import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomBytes, randomUUID as id } from "node:crypto";
import { extname, resolve } from "node:path";
import { readFileSync, statSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { chromium, webkit } from "playwright";
import { modules } from "./fixture.mjs";
import { cdn } from "../scripts/public-assets.mjs";
import { adventure } from "../server/adventure.mjs";
import { admission } from "../server/adventure-cloud.mjs";
import { passage } from "./passages.mjs";
import { adventureTimeMs } from "../crates/pyren3d-viewer/adventure-time.js";
import { parties } from "./teams.mjs";
import { complete, evidence } from "./scores.mjs";

const edge = "https://test.massif.workers.dev";
const secret = randomBytes(32).toString("hex");
const hut = "refuge:way/63820853";
const route = [hut, "refuge:way/1190012180", "refuge:way/220270171"];
const seed = "18446744073709551615";
const save = (avatar, name) =>
  JSON.stringify({
    avatar: { id: avatar, name },
    pack: {
      stock: {
        "salomon-soft-flask-500-42": { total: 1, carried: 1, slot: "bag", water_ml: 250 },
        baudrier: { slot: "worn", carried: 1 },
        "corde-club": { slot: "bag", carried: 1 },
        "clif-bar-chocolate-chip": { total: 2, carried: 2, slot: "bag" },
      },
    },
    runner: { x: 1, y: 2 },
    seed: "SEED",
  }).replace('"SEED"', seed);
function proof(start, seconds) {
  return {
    start: "replayed-v1",
    checks: route,
    members: 2,
    firstDepartureMs: start,
    lastArrivalMs: start + 240000,
    ticks: seconds,
    catalogue: "2026-12-17",
    result: {
      kind: "traverse",
      seconds,
      route: ["Etape"],
      conditions: { team: 2, partial: true, changed: false },
      from: route[0],
      to: route[2],
      via: [route[1]],
      startName: "Hospice",
      finishName: "Rencluse",
      gates: [start, start + 20000, start + 240000],
      movement: [
        [start, start + 20000],
        [start + 220000, start + 240000],
      ],
      metres: 14200,
      ascent: 1600,
      trace: [
        [1, 2, 0],
        [4, 5, 50],
        [6, 7, seconds],
      ],
      packG: 1200,
    },
  };
}
const samples = (t, x) => Array.from({ length: 21 }, (_, i) => [t + i * 1000, x, 0]);

test("rope evidence needs every leg, same itinerary, one minute and every adjacent link", () => {
  const owners = ["a", "b"],
    state = {
      tracks: {},
      links: {},
      invalid: 0,
      arrivals: { a: proof(100000, 1000), b: proof(100000, 1010) },
    };
  const leg = (t, gap = 5) =>
    owners.forEach((owner, i) =>
      evidence(state, owner, { at: t + 20000, positions: samples(t, i * gap) }, { owners, slack: 30 }, {}),
    );
  leg(100000);
  assert.equal(complete(state, owners), false);
  leg(320000);
  assert(complete(state, owners));
  state.arrivals.a.result.gates[1] += 60001;
  assert(!complete(state, owners));
  state.arrivals.a.result.gates[1] -= 60001;
  state.arrivals.a.checks = ["different"];
  assert(!complete(state, owners));
  state.arrivals.a.checks = route;
  leg(320000, 31);
  assert(!complete(state, owners));
});

async function fixture(t, native = false, viewer = false) {
  const start = Date.now() - 400000;
  const calls = [];
  const server = createServer(async (req, res) => {
    if (req.url === "/api/aneto") {
      if (req.headers["x-herisson-replay"] !== secret) {
        res.writeHead(403).end();
        return;
      }
      if (native) return adventure(req, res);
      let text = "";
      for await (const part of req) text += part;
      // Only the trusted replay service is a fixture here. No simulator
      // state or proof is accepted from a player.
      const { body, row } = JSON.parse(text);
      const n = row.revision;
      calls.push(body.op);
      const at = n < 2 ? start + 20000 : start + 240000;
      const write = {
        ...body,
        at,
        revision: row.revision,
        roster: row.roster,
        team: row.team,
        previous: "private",
        display: {
          equipment: { harness: true, rope: 1 },
          team: row.team,
          position: [1, 2],
          traverseTeam: n === 1 ? 2 : null,
        },
        inventory: JSON.parse(save(body.avatar, "P")).pack,
        positions: n ? samples(at - 20000, body.owner === ids[0] ? 0 : 5) : [],
        proofs: n === 2 ? [proof(start, body.owner === ids[0] ? 300 : 312)] : [],
      };
      if (n === 2 && row.team === 1) {
        write.proofs[0].members = 1;
        write.proofs[0].result.conditions.team = 1;
        write.proofs[0].visited = 4;
      }
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify(write));
    }
    if (viewer) {
      const root = resolve("../crates/pyren3d-viewer/dist");
      const path = new URL(req.url, "http://localhost").pathname;
      const file = resolve(root, "." + (path === "/" ? "/index.html" : path));
      if (!file.startsWith(root + "/") || !statSync(file, { throwIfNoEntry: false })?.isFile())
        return res.writeHead(404).end();
      const types = {
        ".js": "text/javascript",
        ".wasm": "application/wasm",
        ".json": "application/json",
        ".html": "text/html",
        ".css": "text/css",
        ".svg": "image/svg+xml",
      };
      res.setHeader("Content-Type", types[extname(file)] ?? "application/octet-stream");
      const data = readFileSync(file);
      return res.end(data);
    }
    if (req.url === "/") {
      res.setHeader("Content-Type", "text/html");
      return res.end('<meta name="aventure-cloud" content="1"><body data-adventure></body>');
    }
    if (
      /^\/(adventure-(cloud|handoff|sync|verified|records|records-board|presence|party|relay|time)|language|project)\.js$/.test(
        req.url,
      )
    ) {
      res.setHeader("Content-Type", "text/javascript");
      return res.end(readFileSync("../crates/pyren3d-viewer" + req.url));
    }
    res.writeHead(404).end();
  });
  const ids = [id(), id()],
    avatars = [id(), id()];
  const port = await new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve(server.address().port)),
  );
  const origin = "http://127.0.0.1:" + port;
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modulesRoot: "..",
      modules,
      compatibilityDate: "2026-04-01",
      durableObjects: { MASSIF: { className: "Massif", useSQLite: true } },
      d1Databases: ["BOARD"],
      bindings: { ORIGIN: origin, EDGE_SECRET: secret, RELAY_SECRET: randomBytes(32).toString("hex") },
    }),
  );
  t.after(async () => {
    await mf.dispose();
    server.close();
  });
  const base = (await mf.ready).port;
  const board = await mf.getD1Database("BOARD");
  await board.prepare(readFileSync("./board.sql", "utf8")).run();
  const open = async (i) => {
    const authorization = "Bearer test" + i;
    return admission(authorization, ids[i], {
      secret,
      endpoint: edge,
      identify: async () => ({ uid: ids[i] }),
      readVerified: async () => ({ revision: 0 }),
      request: (url, opts) => {
        if (url.startsWith(edge)) {
          assert.equal(opts.headers.authorization, "Bearer " + secret);
          return mf.dispatchFetch(url, opts);
        }
        assert.equal(opts.headers.authorization, authorization);
        assert(url.endsWith("/rpc/adventure_sync"));
        if (viewer) return Response.json({ revision: 0 });
        return Response.json({
          revision: 1,
          id: id(),
          write: id(),
          payload: save(avatars[i], "Joueur " + i),
        });
      },
    });
  };
  return { mf, ids, avatars, open, origin, base, board, calls };
}

async function device(t, f, engine, i) {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage(
    i
      ? { isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } }
      : { viewport: { width: 1440, height: 900 } },
  );
  const failures = [];
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === f.origin) return route.continue();
    failures.push("external request");
    return route.abort();
  });
  await page.goto(f.origin);
  let admissions = 0;
  await page.route(f.origin + "/api/aneto", async (route) => {
    admissions++;
    assert.deepEqual(route.request().postDataJSON(), { op: "cloud", owner: f.ids[i] });
    await route.fulfill({ json: await f.open(i) });
  });
  t.after(() => assert.equal(admissions, 1));
  await page.evaluate(
    async ({ owner, base, avatar }) => {
      const { startCloud } = await import("/adventure-cloud.js");
      window.WebSocket = class extends WebSocket {
        constructor(url, protocols) {
          super("ws://127.0.0.1:" + base + new URL(url).pathname, protocols);
        }
      };
      const client = (window.client = await startCloud(owner, crypto.randomUUID(), {
        getSession: async () => ({ data: { session: { user: { id: owner }, access_token: "test" } } }),
        stopAutoRefresh: async () => {},
      }));
      window.call = (method, args) => client.call(method, args);
      window.sync = (a) => window.call("sync", { p_session: client.session, ...a });
      const save = await window.sync({ p_action: "claim" });
      if (JSON.parse(save.payload).avatar.id !== avatar) throw Error("wrong account");
      const session = crypto.randomUUID();
      window.seat = (leave = false) =>
        window.call("seat", { p_owner: owner, p_avatar: avatar, p_session: session, p_leave: leave });
      window.party = (a, changes) =>
        window.call("party", {
          p_avatar: avatar,
          p_session: session,
          p_step: {
            x: 1,
            y: 2,
            harness: true,
            rope: 1,
            speed: 0,
            room: "refuge:way/63820853",
            success: [0],
            available: true,
            ...changes,
          },
          p_action: a,
        });
      window.verify = (args) => window.call("verify", { owner, avatar, ...args });
    },
    { owner: f.ids[i], base: f.base, avatar: f.avatars[i] },
  );
  t.after(() => assert.deepEqual(failures, []));
  return {
    page,
    call: (m, args) => page.evaluate(([method, a]) => window.call(method, a), [m, args]),
    seat: () => page.evaluate(() => window.seat()),
    party: (op, extra = {}, step = {}) =>
      page.evaluate(([action, s]) => window.party(action, s), [{ op, ...extra }, step]),
    verify: (a) => page.evaluate((a) => window.verify(a), a),
  };
}

test("two browsers, no Supabase after admission, two stages, reconnect, consent and withdrawal", async (t) => {
  const f = await fixture(t);
  const { mf, ids, avatars } = f;
  assert.equal((await mf.dispatchFetch(edge + "/v2/open", { method: "POST" })).status, 403);
  const [a, b] = await Promise.all([device(t, f, chromium, 0), device(t, f, webkit, 1)]);
  const both = (fn) => Promise.all([a, b].map(fn));
  const seats = await both((x) => x.seat());
  assert.notEqual(seats[0].seat, seats[1].seat);
  await assert.rejects(a.verify({ op: "read", owner: ids[1] }));
  const fresh = { op: "begin", line: "start:hospice-france", nonce: id(), revision: 0 };
  const begin = await both((x) => x.verify(fresh));
  assert.equal(begin[0].revision, 1);
  assert(!("previous" in begin[0]));
  assert.deepEqual(await a.verify(fresh), begin[0]);
  assert.equal(f.calls.length, 2);
  const nonce = id();
  await a.party("invite", { target: avatars[1], nonce });
  assert.equal((await b.party("accept", { nonce })).members.length, 2);
  const ration = "clif-bar-chocolate-chip";
  const gift = id();
  await a.party("food", { item: ration, target: avatars[1], revision: 1, nonce: gift });
  const read = (x) => x.page.evaluate(() => window.sync({}));
  await assert.rejects(b.party("accept", { nonce: gift, revision: 0 }));
  assert.equal((await read(a)).revision, 1);
  await assert.rejects(b.party("accept", { nonce: gift, revision: 1 })); // recipient already has the ration in the bag
  assert.equal((await read(a)).revision, 1);
  const flask = "salomon-soft-flask-500-42",
    water = id();
  await a.party("water", { item: flask, target: avatars[1], revision: 1, nonce: water });
  await b.party("accept", { nonce: water, revision: 1, container: flask });
  const saves = await both(read);
  assert.deepEqual(
    saves.map((r) => JSON.parse(r.payload).pack.stock[flask].water_ml),
    [100, 400],
  );
  assert(saves.every((r) => r.payload.includes(seed)));
  await both((x) => x.party("tie", { revision: 2 }));
  assert((await a.party("ping")).confirmed);
  const trip = (await a.party("propose", { goal: "sommet:node/4252339778" })).expedition.id;
  await both((x) => x.party("ready", { trip }));
  assert.equal((await a.party("launch", { trip })).expedition.phase, "live");
  const walk = (revision) => ({ op: "walk", revision, inputs: [{ aim: [0, 0] }], nonce: id() });
  const first = await both((x) => x.verify(walk(1)));
  assert(first.every((row) => row.display.traverseTeam === 2));
  await sleep(1050);
  await b.page.evaluate(() => window.seat(true));
  await assert.rejects(a.verify(walk(2)), /Cordée en attente/);
  assert.equal((await a.verify({ op: "read" })).revision, 2);
  await b.page.evaluate(
    () =>
      new Promise((resolve) => {
        client.socket.addEventListener("close", () => resolve(), { once: true });
        client.socket.close();
      }),
  );
  assert.equal((await b.verify({ op: "read" })).revision, 2);
  await b.seat();
  await both((x) => x.party("ping", {}, { quest: "sommet:node/4252339778" }));
  const second = await both((x) => x.verify(walk(2)));
  assert.equal(second[0].accepted + second[1].accepted, 1);
  const [one, two] = await both((x) => x.call("records", {}));
  assert.equal(one.mine[0].seconds, 312);
  assert.deepEqual(one.board, []);
  const result = two.mine[0].id;
  const vote = (x, action, version) =>
    x.call("records", { p_id: result, p_action: action, p_revision: version });
  assert.deepEqual((await vote(a, "publish", 1)).board, []);
  const published = await vote(b, "publish", 2);
  assert.equal(published.board.length, 1);
  for (const key of ["trace", "movement", "gates", "owners", "packG"]) assert(!(key in published.board[0]));
  await sleep(200);
  const exported = await f.board
    .prepare("SELECT summary FROM results WHERE id=?")
    .bind(result)
    .first("summary");
  assert.equal(JSON.parse(exported).seconds, 312);
  for (const key of [...ids, "trace", "movement", "gates", "owners", "packG"])
    assert(!exported.includes(key));
  assert.equal((await vote(a, "remove", 3)).board.length, 0);
  await sleep(200);
  assert.equal(
    await f.board.prepare("SELECT summary FROM results WHERE id=?").bind(result).first("summary"),
    null,
  );
});

test(
  "native Rust replay accepts a real command and refuses manufactured metrics",
  { skip: !process.env.HERISSON_NATIVE_REPLAY },
  async (t) => {
    process.env.AVENTURE_EDGE_SECRET = secret;
    const f = await fixture(t, true);
    const a = await device(t, f, chromium, 0);
    const row = await a.verify({ op: "begin", line: "start:hospice-france", nonce: id(), revision: 0 });
    assert.equal(row.display.drops, 300);
    await sleep(500);
    const body = {
      op: "walk",
      revision: 1,
      inputs: [{ aim: row.display.position, effort: 65, boost: false }],
      nonce: id(),
    };
    await assert.rejects(a.verify({ ...body, seconds: 10 }));
    const moved = await a.verify(body);
    assert.equal(moved.revision, 2);
    assert.equal((await a.verify({ op: "read" })).revision, 2);
  },
);

test(
  "full viewer resumes its Cloudflare session on desktop and phone",
  { skip: !process.env.HERISSON_VIEWER },
  async (t) => {
    process.env.AVENTURE_EDGE_SECRET = secret;
    const f = await fixture(t, true, true);
    const browser = await chromium.launch({
      channel: "chrome",
      args: [
        "--enable-unsafe-webgpu",
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
      ],
    });
    t.after(() => browser.close());
    for (const mobile of [false, true]) {
      const page = await browser.newPage({
        isMobile: mobile,
        hasTouch: mobile,
        viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      });
      page.setDefaultTimeout(16000);
      const grant = await f.open(+mobile);
      const failures = [];
      page.on("pageerror", (e) => failures.push(e.message));
      const sockets = [];
      page.on("websocket", (ws) => sockets.push(new URL(ws.url()).pathname));
      // Include fetches made by the offline service worker on reload.
      await page.context().route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.origin === f.origin) return route.continue();
        // Serve this build's own immutable CloudFront files locally.
        if (url.href.startsWith(cdn)) {
          const file = url.href.slice(cdn.length).match(/^[0-9a-f]{64}(\/.*)$/)?.[1];
          if (file) {
            const response = await route.fetch({ url: f.origin + file });
            return route.fulfill({
              response,
              headers: { ...response.headers(), "access-control-allow-origin": f.origin },
            });
          }
        }
        if (url.hostname.endsWith(".supabase.co")) failures.push(url.pathname);
        return route.abort();
      });
      await page.addInitScript(
        ({ grant, base }) => {
          const user = {
            id: grant.owner,
            identities: [{ id: "fixture", user_id: grant.owner, provider: "custom:coros" }],
          };
          if (!localStorage.getItem("pyren3d.aventure.last-account")) {
            localStorage.setItem("pyren3d.aventure.last-account", user.id);
            localStorage.setItem(
              "sb-qhqeihwpukhviwmrvhll-auth-token",
              JSON.stringify({ access_token: "test", user }),
            );
            sessionStorage.setItem("herisson.expedition.v2", JSON.stringify(grant));
          }
          window.WebSocket = class extends WebSocket {
            constructor(url, protocols) {
              super("ws://127.0.0.1:" + base + new URL(url).pathname, protocols);
            }
          };
        },
        { grant, base: f.base },
      );
      try {
        await page.goto(f.origin + "/#aventure", { waitUntil: "domcontentloaded" });
        await page.locator("input[name=nick]").fill("Cloud");
        await page.locator("button[value=ok].av-primary").click();
        await page.locator("body[data-adventure]").waitFor();
        const free = page.getByText("Explorer librement", { exact: true });
        if (await free.isVisible()) await free.click();
        // A tap on the 2D map starts walking away from the verified start.
        const map = mobile && await page.evaluate(() => document.documentElement.dataset.renderMode === "2d");
        if (mobile && !map) await page.touchscreen.tap(159, 304);
        else if (!mobile) await page.mouse.move(370, 320);
        for (const name of ["book", "collections", "records"]) {
          const button = page.locator("[data-av=" + name + "]:visible").first();
          if (map && name === "book") await button.tap();
          else await button.click();
        }
        await page.locator("summary").filter({ hasText: "Vérifier cette expédition" }).click();
        await page.getByText("Activer le suivi", { exact: true }).click();
        await page.getByText("Arrêter le suivi", { exact: true }).waitFor();
        await page.waitForFunction(async () => (await import("/adventure-presence.js")).people().online);
        assert(sockets.includes("/v1"));
        assert(sockets.includes("/v2/socket"));
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.locator("body[data-adventure]").waitFor();
        await page.waitForFunction(async () => (await import("/adventure-presence.js")).people().online);
        assert.equal(sockets.filter((path) => path === "/v2/socket").length, 2);
        assert.deepEqual(failures, []);
      } catch (e) {
        console.log(
          failures,
          sockets,
          await page.evaluate(async () => {
            const p = (await import("/adventure-presence.js")).people();
            return [p.reason, p.online, Object.keys(localStorage)];
          }),
          (await page.locator("body").innerText()).slice(0, 560),
        );
        throw e;
      }
      await page.close();
    }
  },
);

test("admission imports the private checkpoint once and saves keep exact bytes across takeovers", async (t) => {
  const f = await fixture(t);
  const owner = f.ids[0],
    avatar = f.avatars[0];
  const base = save(avatar, "Pilier"),
    large = base.replace("Pilier", "🦔" + "a".repeat(2200000));
  let reads = 0;
  const grant = () =>
    admission("Bearer test", owner, {
      endpoint: edge,
      secret,
      identify: async () => ({ uid: owner }),
      request: (url, opts) => {
        if (url.startsWith(edge)) return f.mf.dispatchFetch(url, opts);
        reads++;
        return Response.json({ revision: 1, id: id(), write: id(), payload: large });
      },
      readVerified: async (token, args) => {
        assert.deepEqual(args, { p_owner: owner, p_avatar: avatar, p_write: null });
        return { revision: 21, display: { drops: 142 }, inventory: {}, previous: "private" };
      },
    });
  const credentials = await grant();
  assert.equal(reads, 1);
  assert(!JSON.stringify(credentials).includes("private"));
  const a = await device(t, f, chromium, 0);
  assert.equal(reads, 1);
  const sync = (x, fields) => x.page.evaluate((a) => window.sync(a), fields);
  const initial = await sync(a, {});
  assert.equal(initial.payload, large);
  const live = await a.verify({ op: "read" });
  assert.deepEqual(live, { revision: 21, display: { drops: 142 }, accepted: 0 });
  const fields = { p_write: id(), p_adventure: initial.id, p_revision: 1, p_payload: base };
  const ack = await sync(a, fields);
  assert.equal(ack.revision, 2);
  assert.equal((await sync(a, fields)).revision, 2);
  assert((await sync(a, { ...fields, p_payload: large })).conflict);
  assert.equal((await sync(a, { p_action: "history", p_index: 0 })).payload, large);
  const replacement = await grant();
  assert.equal(reads, 1);
  const takeover = await a.page.evaluate(async (grant) => {
    const { Expedition } = await import("/adventure-cloud.js");
    const peer = (window.other = new Expedition(grant));
    peer.session = crypto.randomUUID();
    const claim = (p_action) => peer.call("sync", { p_session: peer.session, p_action });
    const result = await claim("claim");
    if (!result.busy) throw Error("unsafe takeover");
    return claim("takeover");
  }, replacement);
  assert.equal(takeover.payload, base);
  assert((await sync(a, {})).busy);
  await assert.rejects(a.verify({ op: "read" }));
  await a.page.evaluate(() => window.other.call("logout"));
  await assert.rejects(a.page.evaluate(() => window.other.call("resume")));
});

test("the journal passes the latest position to a second socket without a forced takeover", async t => {
  const f = await fixture(t);
  const a = await device(t, f, chromium, 0);
  const result = await a.page.evaluate(async grant => {
    const { Expedition } = await import("/adventure-cloud.js");
    const peer = new Expedition(grant);
    peer.session = crypto.randomUUID();
    const claim = () => peer.call("sync", { p_session: peer.session, p_action: "claim" });
    const original = await window.sync({});
    const last = original.payload.replace('"x":1,', '"x":37,');
    window.client.onHandoff = async () => {
      const ack = await window.sync({
        p_write: crypto.randomUUID(), p_revision: original.revision, p_adventure: original.id,
        p_payload: last, p_compact: true,
      });
      return !ack.payload && !!ack.payloadSha256;
    };
    if (!(await claim()).busy || !(await peer.call("handoff")).ready) throw Error("handoff failed");
    const { payload } = await claim();
    peer.close();
    return JSON.parse(payload).runner.x;
  }, await f.open(0));
  assert.equal(result, 37);
});

test("a missing legacy checkpoint cannot silently create an empty account", async () => {
  const uid = id();
  let requests = 0;
  await assert.rejects(
    admission("Bearer test", uid, {
      endpoint: edge,
      secret,
      identify: async () => ({ uid }),
      request: async (url) => {
        requests++;
        return url.startsWith(edge)
          ? Response.json({ importRequired: true })
          : new Response(null, { status: 503 });
      },
    }),
  );
  assert.equal(requests, 2);
});

test("solo traverses stay private and publish without a trace, a pack or an owner id", async (t) => {
  const f = await fixture(t);
  const a = await device(t, f, chromium, 0);
  for (let revision = 0; revision < 3; revision++)
    await a.verify({ op: revision ? "walk" : "begin", revision, nonce: id() });
  const { mine, board } = await a.call("records", {});
  assert.equal(board.length, 0);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].conditions.team, 1);
  const action = (p_action, p_revision) => a.call("records", { p_action, p_revision, p_id: mine[0].id });
  const result = await action("publish", 1);
  assert.equal(result.board[0].seconds, 300);
  for (const key of [...f.ids, "packG", "trace", "gates", "movement"])
    assert(!JSON.stringify(result.board).includes(key));
  assert((await action("remove", 1)).conflict);
  await assert.rejects(action("share", 2));
  assert.equal((await action("remove", 2)).board.length, 0);
});

// Same positions, calendar and distances as scripts/test-adventure-glacier.sql.
test("only consecutive metres on the same glacier raise the local minimum", () => {
  const winter = Date.parse("2026-11-24T01:50Z");
  const summer = Date.parse("2026-12-29T09:50Z");
  const gear = { lit: true, ice: true };
  const a = { x: 3200, y: -2400 },
    b = { x: 3204, y: -2400 };
  const r = passage(a, b, gear, winter);
  assert.equal(r.metresOnIce, 4);
  assert.equal(r.minimum, 2);
  assert.equal(passage(a, b, { lit: true }, winter).allowed, false);
  const limit = passage({ ...b, iceId: r.iceId, metresOnIce: 346 }, a, gear, winter);
  assert.equal(limit.metresOnIce, 350);
  assert.equal(limit.minimum, 2);
  assert.equal(passage({ ...a, ...limit }, a, gear, winter).metresOnIce, 350);
  const long = passage({ ...a, ...limit }, b, gear, winter);
  assert.equal(long.minimum, 3);
  assert.equal(passage({ ...b, ...long }, a, gear, summer).minimum, 2);
  const exit = passage({ x: 3250, y: -3214, ...long }, { x: 3305, y: -3214 }, gear, winter);
  assert.equal(exit.iceId, null);
  assert.equal(exit.metresOnIce, 0);
});

test("the party measures its own glacier strides and rejects jumps before updating the counter", () => {
  const owner = id(),
    avatar = id();
  const db = {
    online: new Map([[owner, { id: avatar }]]),
    teams: [{ members: [{ owner, id: avatar, x: 3200, y: -2400 }], offers: [] }],
    get: () => ({ payload: '{"pack":{}}' }),
    put() {},
  };
  const now = Date.parse("2026-11-24T01:50Z");
  const ping = (x, seconds) =>
    parties(db, owner, { x, y: -2400, metresOnIce: 9999 }, { op: "ping" }, now + seconds * 1000);
  assert.equal(ping(3200, 0).minimum, 2);
  ping(3202, 1);
  db.teams = structuredClone(db.teams);
  ping(3202, 5);
  assert.throws(() => ping(3300, 8), /trop éloignée/);
  const response = ping(3200, 9);
  assert.equal(db.teams[0].members[0].metresOnIce, 4);
  assert.equal(response.minimum, 2);
  assert(!("metresOnIce" in response.members[0]));
});

test("one SQLite change per rope batch across restarts, retries and roster rotation", async (t) => {
  const { DatabaseSync } = await import("node:sqlite");
  const { Journal } = await import("./session.mjs");
  const { depart } = await import("./teams.mjs");
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  const ctx = {
    getWebSockets: () => [],
    storage: {
      sql: {
        exec: (query, ...args) => {
          const rows = sql.prepare(query).all(...args);
          return { toArray: () => rows };
        },
      },
      transactionSync(fn) {
        sql.exec("BEGIN");
        try {
          const result = fn();
          sql.exec("COMMIT");
          return result;
        } catch (error) {
          sql.exec("ROLLBACK");
          throw error;
        }
      },
    },
  };
  const changes = () => sql.prepare("SELECT total_changes() AS n").get().n;
  const owners = Array.from({ length: 4 }, () => id());
  const epoch = id(),
    lease = { hash: id(), session: id(), until: Date.now() + 90000 };
  const display = { equipment: { harness: true, rope: true }, position: [0, 0] };
  const restart = () => {
    const db = new Journal(ctx, {});
    for (const owner of owners) db.online.set(owner, lease);
    for (const m of db.teams[0]?.members ?? []) m.seen = Date.now();
    return db;
  };
  let db = restart();
  db.put("auth:" + lease.hash, {});
  db.put("teams", [
    {
      epoch,
      offers: [],
      members: owners.map((owner) => ({
        id: id(),
        owner,
        tied: true,
        harness: true,
        rope: true,
        allowed: true,
        x: 0,
        y: 0,
      })),
    },
  ]);
  db.put("proof:" + epoch, { tracks: {}, links: {}, invalid: 42, pending: {} });
  for (const owner of owners) {
    db.put("save:" + owner, { id: id() });
    db.put("lease:" + owner, lease);
    db.put("live:" + owner, { revision: 0, display });
  }
  t.mock.method(globalThis, "fetch", async (_, options) => {
    const { row, body } = JSON.parse(options.body);
    assert.equal(row.checkpoint, undefined);
    assert.equal(row.team, 4);
    const at = (body.revision + 1) * 3500;
    const positions = Array.from({ length: 35 }, (_, i) => [at - 3400 + i * 100, 1.123456789, 2.123456789]);
    return Response.json({
      ...body,
      team: row.team,
      roster: row.roster,
      previous: "private",
      display,
      at,
      positions,
      proofs: [],
    });
  });
  const before = changes();
  for (let n = 0; n < 240; n++) {
    db = restart();
    const owner = owners[n % 4];
    const body = { op: "walk", nonce: id(), revision: Math.floor(n / 4) };
    const result = await db.verify(owner, body, lease);
    assert.equal(result.checkpoint, undefined);
    assert.deepEqual(await db.verify(owner, body, lease), result);
    const checkpoint = db.get("live:" + owner).checkpoint;
    assert.equal(checkpoint.seq, n + 1);
    assert.equal(checkpoint.proof.invalid, 42);
    assert.equal(Object.keys(checkpoint.proof.tracks).length, Math.min(n + 1, 4));
  }
  assert.equal(changes() - before, 240);
  const key = "live:" + owners[0];
  const snapshot = db.get(key);
  snapshot.previous = "a".repeat(520000);
  const baseline = changes();
  db.put(key, snapshot);
  assert.equal(changes() - baseline, 1);
  snapshot.previous = "雪".repeat(650000);
  db.put(key, snapshot);
  assert(db.read(key).startsWith("#"));
  assert.deepEqual(db.get(key), snapshot);
  db.atomic(() => depart(db, owners[0]));
  assert.equal(db.get("proof:" + epoch), undefined);
  for (const owner of owners) assert.equal(db.get("live:" + owner).checkpoint, undefined);
});

// Same one-second real-time boundaries as Rust and PostgreSQL.
test("party lamps follow the sun on ice, Coronas and ridges only", () => {
  const cases = readFileSync(new URL("../scripts/adventure-daylight.csv", import.meta.url), "utf8");
  for (const row of cases.trim().split("\n").slice(1)) {
    const [scene, real, required] = row.split(",");
    const now = Number(real) * 1000;
    assert.equal(adventureTimeMs(now), Number(scene) * 1000, row);
    for (const [x, y] of [[3200, -2400], [3090, -2879], [3390, -3205]]) {
      const p = { x, y };
      assert.equal(passage(p, p, { ice: true, lit: false }, now).allowed, required === "false", row);
      assert.equal(passage(p, p, { ice: true, lit: true }, now).allowed, true);
    }
    const valley = { x: 200, y: 2300 };
    assert.equal(passage(valley, valley, {}, now).allowed, true);
  }
});

test("a local closure survives a stationary reconnection until the party backtracks", () => {
  const owner = id(), avatar = id();
  const db = {
    online: new Map([[owner, { id: avatar }]]),
    teams: [{ members: [{ owner, id: avatar, x: 200, y: 2300 }], offers: [] }],
    get: () => ({ payload: '{"pack":{}}' }),
    put() {},
  };
  const ping = (x, seconds, gate = {}) =>
    parties(db, owner, { x, y: 2300, gate }, { op: "ping" }, 100000 + seconds * 1000);
  assert.deepEqual(ping(202, 1, { reason: "blocked" }).retry, [200, 2300]);
  db.teams = structuredClone(db.teams);
  assert.deepEqual(ping(202, 7).retry, [200, 2300]);
  assert.deepEqual(ping(203, 8).retry, [200, 2300]);
  assert.equal(ping(200, 9).retry, undefined);
  assert.deepEqual(ping(202, 10, { minimum: 3 }).retry, [200, 2300]);
});

for (const size of [2, 3]) test(`glacier approach, reconnect and summit receipt for ${size}`, () => {
  let now = Date.UTC(2026, 11, 28, 2);
  const summit = "sommet:node/4252339778";
  const members = Array.from({ length: size }, () => ({
    owner: id(), id: id(), x: 2900, y: -2500, seen: now, tied: true, harness: true, rope: true, allowed: true,
  }));
  const worn = { slot: "worn", carried: 1 };
  const payload = JSON.stringify({ pack: { light: 1, stock: {
    baudrier: worn, "corde-30": { slot: "bag", carried: 1 },
    "frontale-compacte": { ...worn, charge: 1 }, "petzl-irvis-leverlock-fil": worn,
    "petzl-gully-45-panne": { slot: "hand", carried: 1 },
  } } });
  const db = {
    online: new Map(members.map(m => [m.owner, { id: m.id, until: now + 600000 }])),
    teams: [{ members, offers: [] }], get: () => ({ payload }), put() {},
  };
  const ping = (m, x, y) => parties(db, m.owner, { x, y, harness: true, rope: 1, summit }, { op: "ping" }, now);
  let result;
  for (const [x, y] of [[3070, -2500], [3251, -2500], [3415, -3205]]) {
    const { x: a, y: b } = members[0];
    const n = Math.ceil(Math.hypot(x - a, y - b) / 4);
    for (let i = 1; i <= n; i++) {
      now += 400;
      for (const m of members) {
        result = ping(m, a + (x - a) * i / n, b + (y - b) * i / n);
        assert.equal(result.incomplete, false);
      }
    }
    if (x === 3070) {
      now += 4000;
      assert.equal(ping(members[0], x, y).paused, true);
      for (const m of members) result = ping(m, x, y);
      assert.equal(result.confirmed, true);
    }
  }
  assert.ok(result.receipt);
  assert.equal(result.approved, summit);
});
