// Exercise a local Trunk build with real Aventure commands, terrain and saves.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const dist = resolve(process.argv[2] ?? fileURLToPath(new URL("../crates/pyren3d-viewer/dist", import.meta.url)));
const catalogue = JSON.parse(await readFile(new URL("../crates/pyren3d-terrain/voies.v1.json", import.meta.url)));
const [foot, top] = catalogue.walls.find(w => w.id === "prairie").anchors;
const html = await readFile(join(dist, "index.html"), "utf8");
const [, js, wasm] = html.match(/await start\("([^"]+)", "([^"]+)"\)/);

async function boot(page, mobile, rain, map, start = "climb", date) {
  // Bypass account startup. No request leaves this ephemeral browser context.
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    const file = decodeURIComponent(url.pathname.slice(1));
    if (url.origin !== "http://localhost" || file.includes("..")) return route.abort();
    if (!file) return route.fulfill({
      contentType: "text/html", body: html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ""),
    });
    return route.fulfill({ path: join(dist, file) }).catch(() => route.abort());
  });
  await page.clock.setFixedTime(new Date(date ?? (rain ? "2026-12-25T06:40:00Z" : "2026-12-21T01:20:00Z")));
  await page.goto(`http://localhost/?qualite=${start.quality ?? "eco"}${map ? "&rendu=2d" : ""}#aventure`);
  await page.evaluate(async ({ js, wasm, mobile, start }) => {
    // Headless Chromium can lack a presentable WebGPU surface. Skip only
    // landscape submissions. The wall uses its normal 2D canvas and controls.
    let surface;
    GPUQueue.prototype.submit = () => {};
    GPUCanvasContext.prototype.getCurrentTexture = function () {
      const { device, format, viewFormats, usage } = this.getConfiguration();
      const { width, height } = this.canvas;
      if (surface?.width !== width || surface.height !== height) {
        surface?.destroy();
        surface = device.createTexture({ format, viewFormats, usage, size: [width, height] });
      }
      return surface;
    };
    if (start !== "poles")
      document.querySelector("#viewport").style.cssText = "width:160px!important;height:110px!important";
    document.body.hidden = false;
    document.body.dataset.adventureOnly = "";
    document.body.dataset.account = "prairie-fixture";
    if (mobile) (await import("./mobile.js")).installMobile();
    window.pyren3dAssetUrl = path => path;
    window.pyren3dStartFrames = frame => { window.advance = frame; };
    await import("./hud.js");
    await import("./faune.js");
    const bindings = await import(js);
    const instance = await bindings.default({ module_or_path: await fetch(wasm) });
    dispatchEvent(new CustomEvent("TrunkApplicationStarted", { detail: { wasm: instance } }));
  }, { js, wasm, mobile, start });
  await page.waitForFunction(() => window.pyren3dCourse || !document.querySelector("#fatal").hidden,
    null, { timeout: 180_000 });
  assert.equal(await page.locator("#viewport").getAttribute("data-backend"), map ? "2d" : "webgpu");
  await page.evaluate(async ({ foot: [x, y, h], mobile, start }) => {
    window.command = (action, extra = {}) => {
      const response = JSON.parse(window.pyren3dCourse(JSON.stringify({ action, ...extra })));
      if (response.error) throw new Error(response.error);
      return response;
    };
    const save = JSON.parse(command("new-adventure", { avatar: { name: "Test" } }).payload);
    const firstWalk = start === "first";
    if (start.rockFace) {
      // A 56.6° rock slope on the common simulation grid, west of La Rencluse.
      const heading = start.down ? 180 : 0;
      const at = { x: 1500, y: start.down ? 882.5 : 880 };
      Object.assign(save.runner, at, { heading, course_deg: heading, look_deg: heading });
      Object.assign(save.simulation.origin, at, { h: start.down ? 2463.19 : 2459.38 });
      const carry = (id, slot) => {
        save.pack.stock[id] = { total: 1, carried: 1, slot, water_ml: 0, charge: 0 };
      };
      carry("sac-expedition-50", "worn");
      if (start.kit) {
        for (const id of ["casque-escalade", "baudrier-club"]) carry(id, "worn");
        for (const id of ["assureur-descendeur", "mousquetons-vis", "degaines-6",
          "chaussons-escalade", "corde-escalade-40"]) carry(id, "bag");
      }
    } else if (start === "meal") {
      const item = { total: 1, carried: 1, water_ml: 0, charge: 0, slot: "bag" };
      save.pack.stock["ceinture-trail-2"] = { ...item, slot: "worn" };
      save.pack.stock["clif-bar-chocolate-chip"] = { ...item, total: 6, carried: 6 };
      save.pack.stock["salomon-soft-flask-500-42"] = { ...item, water_ml: 500 };
    } else if (start === "poles") {
      const item = { total: 1, carried: 1, water_ml: 0, charge: 0 };
      save.pack.stock["gps-randonnee"] = { ...item, slot: "worn" };
      save.pack.stock["kiprun-trail-carbone-120"] = { ...item, slot: "hand" };
    } else if (!firstWalk) {
      Object.assign(save.runner, { x, y });
      Object.assign(save.simulation.origin, { x, y, h });
      save.journey.school_kit = true;
      if (mobile) save.simulation.fatigue.arms = 0.35;
    }
    const payload = JSON.stringify(save);
    if (!command("validate-adventure", { payload }).valid) throw new Error("Invalid test save");
    localStorage.setItem("pyren3d.aventure.v1." + document.body.dataset.account, payload);
    if (firstWalk) {
      // Exercise the real session lock, local commit and exit on a test account.
      const { SUPABASE_URL } = await import("./project.js");
      const id = document.body.dataset.account;
      const user = { id, identities: [{ id, user_id: id, provider: "custom:strava" }] };
      Object.defineProperty(navigator, "onLine", { value: false });
      localStorage.setItem("pyren3d.aventure.last-account", id);
      localStorage.setItem("sb-" + new URL(SUPABASE_URL).hostname.split(".")[0] + "-auth-token",
        JSON.stringify({ user, access_token: "offline-fixture" }));
      const { startAdventure } = await import("./adventure-sync.js");
      await startAdventure();
    } else {
      document.body.dataset.adventure = "";
      if (!command("join-adventure").joined) throw new Error("Could not join Aventure");
    }
    dispatchEvent(new CustomEvent("adventure-joined", { detail: { created: firstWalk } }));
    window.frameTime = performance.now();
  }, { foot, mobile, start });
}

// Drive the real Rust simulation independently of the speed of the test machine.
function step(page, count = 0) {
  return page.evaluate(count => {
    for (let i = 0; i < count; i++) window.advance(window.frameTime += 100);
    const { journal: { rock, position }, fatigue: { arms }, paused, weather } = command("hud-now");
    return { rock, position, arms, paused, weather };
  }, count);
}

async function rockFace(page, options) {
  const { mobile, down, kit } = options;
  await boot(page, mobile, false, false, { rockFace: true, ...options });
  await step(page, 8);
  const read = () => page.evaluate(() => {
    const { alt, slope, velocity, journal } = command("hud-now");
    const { ground } = JSON.parse(window.pyren3dTrailInfo());
    return { alt, slope, velocity, ground, uphill: journal.offRoute, ...journal.recording };
  });
  await page.evaluate(() => {
    window.pyren3dTrailSet({ snap: false });
    command("adventure", { op: "record", id: "start" });
  });
  await step(page, 3);
  const initial = await read();
  await page.keyboard.down("ArrowUp");
  await step(page, 35);
  const moving = await read();
  // The HUD polls independently. Keep the simulation at the same instant.
  if (kit) await page.waitForFunction(label => document.getElementById("rh-terrain").textContent === label,
    down ? "Désescalade hors voie" : "Escalade hors voie", { timeout: 5000 });
  await page.keyboard.up("ArrowUp");
  await step(page, 6);
  const stopped = await read();
  for (const { alt, ground } of [initial, moving, stopped]) {
    assert.equal(ground.level, 6);
    assert.ok(Math.abs(alt - ground.alt) < 0.002);
    assert.ok(Math.abs(alt - ground.support) < 0.002);
  }
  assert.equal(stopped.uphill, undefined);
  assert.equal(stopped.velocity, 0);
  assert.ok((down ? -moving.slope : moving.slope) > 1.2);
  if (!kit) {
    assert.equal(moving.uphill, undefined);
    assert.equal(stopped.meters, 0);
    assert.equal(stopped.up + stopped.down, 0);
  } else {
    assert.equal(moving.uphill, !down);
    assert.ok(moving.velocity > 0 && moving.velocity < 0.06);
    const gain = (stopped.alt - initial.alt) * (down ? -1 : 1);
    assert.ok(gain > 0.1 && gain < 1);
    assert.ok(Math.abs((down ? stopped.down : stopped.up) - gain) < 0.01);
    assert.equal(down ? stopped.up : stopped.down, 0);
  }
  return stopped;
}

async function walkWithPoles(page, mobile) {
  await boot(page, mobile, false, false, "poles");
  await step(page, 5);
  await page.evaluate(() => command("hud-control", { name: "camera", value: "chase" }));
  const initial = await step(page, 15);
  // The HUD polls independently of the simulation. A slow WebGPU startup
  // can leave the controls hidden in panorama mode during these frames.
  await page.mouse.move(30, 50);
  if (mobile) {
    await page.locator("#rh-dots [data-page=terrain]").tap();
    await page.locator("#rh-dots [data-page=terrain][aria-current=true]").waitFor();
  }
  const terrain = page.locator("#viewport");
  const { width, height } = await terrain.boundingBox();
  const position = { x: Math.round(width * 0.6), y: Math.round(height * (mobile ? 0.55 : 0.58)) };
  if (mobile) await terrain.tap({ position });
  else await terrain.click({ position });
  const walked = await step(page, 20);
  assert.notDeepEqual(walked.position, initial.position, "la marche démarre avec les bâtons en main");
  const { status, pack } = await page.evaluate(() => command("adventure", { op: "info", view: "pack" }));
  assert.equal(status.gps, true);
  assert.ok(pack.items.some(i => i.kind === "poles" && i.qty && i.slot === "hand"));
  assert.equal(pack.handErrors.gps, "Libère une main.", "manipuler le GPS demande toujours une main libre");
}

async function afterMeal(page, mobile) {
  await boot(page, mobile, false, true, "meal");
  await step(page, 6);
  const read = () => page.evaluate(() => {
    const { vitals, journal, time, distance, water, portions } = command("hud-now");
    return { digestion: vitals.digestion, grams: vitals.digestingG, ml: vitals.absorbingMl,
      question: journal.incident?.kind, unchanged: { time, distance, water, portions } };
  });
  await page.evaluate(() => {
    for (let i = 0; i < 5; i++) command("adventure", { op: "eat", id: "clif-bar-chocolate-chip" });
    command("adventure", { op: "drink", id: "salomon-soft-flask-500-42" });
  });
  await page.keyboard.down("ArrowUp");
  await step(page, 80);
  await page.keyboard.up("ArrowUp");
  await step(page, 600);
  const before = await read();
  assert.equal(before.digestion, "nausea");
  assert.equal(before.question, "gut");
  assert.ok(before.grams > 0 && before.ml > 0);
  if (mobile) await page.evaluate(() => dispatchEvent(new Event("pagehide")));
  else await page.evaluate(() => command("leave-adventure"));
  await page.clock.setFixedTime(new Date("2026-12-21T09:20:00Z"));
  if (mobile) await page.evaluate(() => dispatchEvent(new Event("pageshow")));
  else await page.evaluate(() => command("join-adventure"));
  const back = await read();
  assert.deepEqual(back.unchanged, before.unchanged);
  assert.equal(back.digestion, "comfortable");
  assert.equal(back.grams, 0);
  assert.equal(back.ml, 0);
  assert.equal(back.question, undefined);
}

async function firstWalk(page) {
  await boot(page, true, false, true, "first");
  const initial = await step(page, 5);
  await page.locator("#av-tutorial").waitFor();
  assert.equal(await page.locator("#av-direction").isVisible(), false);
  await page.locator("#av-tutorial [data-lesson=stop]").tap();
  const goal = page.locator("#av-direction [data-av=field-goal]");
  await goal.waitFor();
  assert.match(await goal.innerText(), /Hospice de France/);
  await goal.tap();
  assert.equal(await page.locator("#av-dialog[open] .av-pages [aria-current=page]").innerText(), "Objectifs");
  await page.locator('#av-dialog [data-av=start]').tap();
  await page.locator('#av-dialog [data-av=approach]').waitFor();
  await step(page, 5);
  assert.equal(await page.locator('#av-tutorial[data-mode=playing]').count(), 0, "le trajet laisse le tutoriel désactivé");
  await page.locator("#av-dialog [data-av=close]").tap();
  assert.equal(await page.locator('[data-h="stop-walk"] span').innerText(), "Arrêter le trajet");
  await page.locator("#rh-dots [data-page=terrain]").tap();
  await page.locator("#rh-pause").tap();
  await page.locator("#rh-pause[aria-label=Reprendre]").waitFor();
  const menu = page.locator("#av-idle[open]");
  await menu.waitFor();
  assert.equal(await menu.locator("[data-pause=finish]").isVisible(), false);
  assert.ok(await menu.evaluate(d => d.scrollWidth <= d.clientWidth && d.scrollHeight <= d.clientHeight));
  await menu.locator("[data-pause=reduce]").tap();
  const reopen = page.locator("#av-pause-menu");
  await reopen.waitFor();
  await page.waitForFunction(() => document.activeElement?.id === "av-pause-menu");
  await reopen.press("Enter");
  await menu.locator("[data-pause=save]").waitFor();
  assert.ok((await step(page, 5)).paused);
  await page.keyboard.press("Escape");
  await reopen.waitFor();
  assert.ok(await reopen.evaluate(el => el.getBoundingClientRect().right <= document.querySelector(".rh-weather").getBoundingClientRect().left));
  await page.locator("#av-fallback").tap({ position: { x: 70, y: 310 } });
  await page.locator("#av-feed", { hasText: "Choisis Reprendre pour marcher" }).waitFor();
  const paused = await step(page, 5);
  assert.ok(paused.paused);
  assert.deepEqual(paused.position, initial.position);
  await page.locator("#rh-pause").tap();
  await page.locator("#rh-pause[aria-label=Pause]").waitFor();
  assert.equal(await reopen.isVisible(), false);
  await page.evaluate(() => command("adventure", { op: "record", id: "start" }));
  await step(page, 25);
  await page.locator("#rh-pause").tap();
  await menu.locator("[data-pause=finish]").waitFor();
  const recording = await page.evaluate(() => command("hud-now").journal.recording);
  assert.ok(recording.seconds > 0);
  const readSave = () => localStorage.getItem("pyren3d.aventure.v1.prairie-fixture");
  const last = await page.evaluate(readSave);
  assert.deepEqual(JSON.parse(last).journey.activity.current, recording, "Pause sauvegarde le dernier pas");
  await page.evaluate(() => {
    window.write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === "pyren3d.aventure.v1.prairie-fixture") throw new DOMException("quota", "QuotaExceededError");
      return window.write.call(this, key, value);
    };
  });
  await menu.locator("[data-pause=save]").tap();
  await menu.getByRole("alert").filter({ hasText: "La partie reste ouverte" }).waitFor();
  for (const [width, height] of [[568, 320], [320, 568]]) {
    await page.setViewportSize({ width, height });
    assert.ok(await menu.evaluate(d => d.scrollWidth <= d.clientWidth && d.scrollHeight <= d.clientHeight));
  }
  assert.equal(new URL(page.url()).hash, "#aventure");
  assert.equal(await page.evaluate(readSave), last);
  assert.equal((await step(page)).paused, true);
  await page.evaluate(() => { Storage.prototype.setItem = window.write; });
  await menu.locator("[data-pause=save]").tap();
  await page.waitForURL(/#accueil$/);
  assert.equal(await page.locator("body[data-adventure]").count(), 0);
  await page.evaluate(async () => {
    location.hash = "aventure";
    await (await import("./adventure-sync.js")).startAdventure();
  });
  assert.deepEqual(await page.evaluate(() => command("hud-now").journal.recording), recording);
  assert.deepEqual((await step(page)).position, paused.position);
  await step(page, 5); // Paint the HUD for the new session.
  await page.locator("#rh-pause[aria-label=Pause]").tap();
  page.once("dialog", dialog => dialog.dismiss());
  await menu.locator("[data-pause=finish]").tap();
  assert.ok(await page.evaluate(() => command("hud-now").journal.recording));
  page.once("dialog", dialog => dialog.accept());
  await menu.locator("[data-pause=finish]").tap();
  await page.locator("#av-dialog[open]").waitFor();
  assert.equal(await page.evaluate(() => command("hud-now").journal.recording), null);
  assert.equal(await page.locator("body[data-adventure]").count(), 1);
}

// Keep both meals within service hours on the shared Adventure clock.
async function refuge(page) {
  await boot(page, true, false, true, "first", "2026-12-30T21:15:00Z");
  const advanceClock = async seconds => {
    const now = await page.evaluate(() => Date.now());
    await page.clock.setFixedTime(new Date(now + Math.ceil(seconds * 1000)));
  };
  const room = page.locator("#av-room");
  const desk = page.locator("#av-dialog");
  const action = key => desk.locator('[data-av="' + key + '"]:visible').tap();
  const press = name => page.getByRole("button", { name, exact: true }).tap();
  const service = async key => {
    if (await desk.isVisible()) await action("close");
    if (!await room.evaluate(r => r.hasAttribute("data-list"))) await room.locator("[data-list]").tap();
    await room.locator('nav [data-av="' + key + '"]').tap();
    await desk.waitFor();
  };
  const carried = () => page.evaluate(() => command("adventure", { op: "info", view: "pack" }).pack.items
    .filter(i => i.qty).map(i => [i.kind, i.slot]));
  await step(page, 8);
  await press("Explorer librement");
  await step(page, 4);
  await page.locator("#rh-dots [data-page=activity]").tap();
  const goal = page.locator("#av-goal");
  await goal.filter({ hasText: "Rejoindre" }).tap();
  // Walk ahead along the driveway before handing steering back to the GPS.
  await step(page, 5);
  const remaining = () => page.evaluate(() => command("hud-now").walkRemaining);
  const before = await remaining();
  await page.keyboard.down("ArrowUp");
  await step(page, 25);
  await page.keyboard.up("ArrowUp");
  await press("Reprendre le guidage");
  const resumed = await remaining();
  assert.ok(resumed > 0 && resumed < before, "le guidage doit reprendre plus loin sur le chemin");
  await step(page, 315);
  // The HUD polls independently of the accelerated simulation.
  await goal.filter({ hasText: "Entrer au refuge" }).tap();
  await step(page, 5);
  await page.locator("#av-room:not(.hut-loading)").waitFor();
  await service("advice");
  await desk.locator("[data-keeper-destination]").selectOption({ label: "Sommet · Torre Cordier" });
  await desk.locator('[data-av="route-gear"][data-id="crampons"]').first().tap();
  const product = desk.locator(".av-item[data-locked]").first();
  await product.tap();
  assert.ok(await desk.locator(".av-detail[data-item]").isVisible());
  assert.equal(await desk.locator('[data-av="pay"]').count(), 0);
  await action("back");
  await action("back");
  assert.equal(await desk.locator("[data-keeper-destination] option:checked").innerText(), "Sommet · Torre Cordier");
  await service("pack");
  await action("kits");
  assert.equal(await desk.locator(".av-kit-choice input:checked").count(), 8);
  await desk.locator("#av-config").fill("Flasque seule");
  await press("Tout décocher");
  const flask = desk.locator('[data-kit-id="salomon-soft-flask-500-42"]');
  await flask.locator("input").tap();
  await flask.locator("select").selectOption("hand");
  await action("save");
  await action("load");
  const confirm = page.locator("dialog.av-kit-confirm");
  assert.equal(await confirm.locator("li").count(), 7);
  await confirm.locator('[value="cancel"]').tap();
  assert.equal((await carried()).length, 8);
  await action("load");
  await press("Confirmer le kit");
  await desk.locator(".av-kit-picker").waitFor({ state: "hidden" });
  await step(page, 15);
  assert.deepEqual(await carried(), [["bottle", "hand"]]);
  await action("close");
  // The refuge banner updates on the next HUD tick, independently of the simulation.
  await room.getByText("Tenue incomplète", { exact: true }).waitFor();
  await service("advice");
  await desk.locator("[data-keeper-destination]").selectOption({ label: "Initiation · Boucle de l’Hospice" });
  await press("Partir quand même");
  await press("Suivre seulement");
  await press("Remettre ma tenue");
  await desk.getByText(/Tenue remise/).waitFor();
  assert.ok(await room.isVisible());
  const dressed = await carried();
  for (const kind of ["shoes", "shorts", "top"])
    assert.ok(dressed.some(([k, slot]) => k === kind && slot === "worn"));
  assert.ok(dressed.some(([k, slot]) => k === "bottle" && slot === "hand"));
  await service("pack");
  await action("wardrobe");
  await press("Se déchausser");
  await step(page, 25);
  assert.ok(!(await carried()).some(([k]) => k === "shoes"));
  await action("close");
  assert.match(await room.locator(".hut-gift b").innerText(), /Tenue incomplète/);
  await service("pack");
  await action("wardrobe");
  assert.ok(await desk.locator(".av-foot-check [data-feet]").isVisible());
  assert.match(await desk.innerText(), /Aucune ampoule signalée/);
  await press("Se rechausser");
  await step(page, 25);
  assert.ok((await carried()).some(([k, slot]) => k === "shoes" && slot === "worn"));
  await action("close");
  assert.ok(!await room.locator(".hut-gift[data-missing]").isVisible());
  await service("kitchen");
  await desk.locator(".av-meal-tip").waitFor();
  assert.match(await desk.innerText(), /Soupe de l’Hospice/);
  const report = () => page.evaluate(() => command("adventure", { op: "info", view: "report" }).journey);
  await service("bench");
  await action("nap");
  await step(page, 4);
  const restPanel = page.locator("#hut-rest");
  await restPanel.waitFor();
  const beforeNap = await report();
  assert.ok(Math.abs(beforeNap.rest.remaining - 1200 / 3.25) < 1);
  await page.evaluate(() => dispatchEvent(new Event("pagehide")));
  await advanceClock(60);
  await page.evaluate(() => dispatchEvent(new Event("pageshow")));
  await step(page, 4);
  assert.ok(Math.abs((await report()).rest.remaining - beforeNap.rest.remaining + 60) < 1);
  await restPanel.locator('[data-av="wake"]').tap();
  await step(page, 4);
  await restPanel.waitFor({ state: "hidden" });
  assert.equal((await report()).rest, null);
  assert.equal((await report()).completed, beforeNap.completed);
  assert.ok(!await desk.isVisible());
  await service("advice");
  await desk.locator("[data-keeper-destination]").selectOption({ label: "Initiation · Boucle de l’Hospice" });
  await press("Préparer le lendemain");
  for (const night of ["sleep", "half-board"]) {
    if (night === "half-board") await service("dorm");
    const forecast = desk.locator(".av-night-forecast");
    await forecast.waitFor();
    assert.match(await forecast.innerText(), /Boucle de l’Hospice/);
    assert.equal(await forecast.locator("tbody tr:visible").count(), 5);
    assert.equal(await desk.locator("#sleep-hours").inputValue(), night === "sleep" ? "8" : "4");
    const full = await forecast.locator("[data-night-outcome]").innerText();
    await desk.locator("#sleep-hours").press("Home");
    assert.equal(await desk.locator("#sleep-hours").inputValue(), "4");
    assert.equal(await forecast.locator("tbody tr[aria-current] th").innerText(), "4 h");
    if (night === "sleep") assert.notEqual(await forecast.locator("[data-night-outcome]").innerText(), full);
    const bedtime = await page.evaluate(() => command("hud-now").scene);
    await action(night);
    await step(page, 8);
    const { rest } = await report();
    assert.equal(rest?.kind, "sleep", night);
    assert.ok(Math.abs(rest.remaining - 4 * 3600 / 3.25) < 1, JSON.stringify(rest));
    await restPanel.waitFor();
    // Return partway through the first night and after the second one.
    await page.evaluate(async () => (await import("./adventure-sync.js")).saveAndLeaveAdventure());
    await room.waitFor({ state: "hidden" });
    await advanceClock(night === "sleep" ? 2400 : rest.remaining + 30);
    await page.evaluate(async () => {
      location.hash = "aventure";
      await (await import("./adventure-sync.js")).startAdventure();
    });
    if (night === "sleep") {
      await step(page, 4);
      await restPanel.waitFor();
      const left = (await report()).rest.remaining;
      assert.ok(Math.abs(left - rest.remaining + 2400) < 1);
      await advanceClock(left);
    }
    await step(page, 8);
    assert.equal((await report()).rest, null, night);
    await desk.waitFor();
    const journey = await report();
    assert.equal(journey.completed, 1);
    assert.equal(journey.drops, night === "sleep" ? 280 : 180);
    assert.match(await desk.innerText(), night === "sleep" ? /Effort actif/ : /Repos au refuge/);
    const wake = desk.locator(".av-wake");
    assert.match(await wake.innerText(), /4 h de repos[\s\S]*Forme[\s\S]*Boucle de l’Hospice/);
    assert.equal(journey.last.hutWake.breakfast, night === "half-board");
    assert.ok(Math.abs(journey.last.at - bedtime - 4 * 3600) < 1, "quatre heures se sont écoulées au réveil");
    await wake.locator('[data-av="wardrobe"]').tap();
    await action("back");
    await wake.locator('[data-av="morning-trip"]').tap();
    assert.equal(await desk.locator("[data-keeper-destination] option:checked").innerText(), "Initiation · Boucle de l’Hospice");
    const stage = await page.evaluate(() => command("adventure", { op: "info", view: "advice" }).journey.lastStage);
    assert.ok(stage && !stage.restOnly);
    assert.ok((await desk.innerText()).includes("Dernière étape · " + Math.round(stage.ascentM) + " m"));
  }
}

async function effortAndRescue(page) {
  await boot(page, false, true, true);
  await step(page, 5);
  const intensity = () => page.evaluate(() => command("hud-now").intensity);
  const start = await intensity();
  const slider = page.locator("#rh-power");
  const { x, y, width, height } = await slider.boundingBox();
  const move = portion => page.mouse.move(x + portion * width, y + height / 2);
  await move(start / 100);
  await page.mouse.down();
  for (const [portion, hint] of [[0.9, /fatigue/], [0.4, /réserves/], [0.1, /Marche douce/]]) {
    await move(portion);
    await step(page, 4);
    assert.equal(await intensity(), start);
    assert.equal(await page.locator("#rh-target-label").innerText(), "Aperçu");
    assert.match(await page.locator("#rh-power-preview").innerText(), hint);
  }
  const draft = Number(await slider.inputValue());
  await page.mouse.up();
  await step(page, 4);
  assert.equal(await intensity(), draft);
  assert.equal(await page.locator("#rh-power-preview").isVisible(), false);
  assert.equal(await page.locator("#rh-target-label").innerText(), "Consigne");

  await page.locator("[data-av=rescue]").click();
  await page.locator("#av-dialog [data-av=call]").click();
  await step(page, 8);
  const dialog = page.locator("#av-dialog[open]");
  assert.match(await dialog.innerText(), /Secours demandé.*Avant de repartir/s);
  await dialog.locator("[data-av=autonomy]").click();
  assert.match(await dialog.innerText(), /Mon itinéraire.*Choisir une arrivée/s);
}

async function play(page, mobile, rain, map, reference) {
  const wall = page.locator("#prairie-climb");
  const press = (selector, options) => mobile ? page.locator(selector).tap(options) : page.locator(selector).click(options);
  async function checkStartingArms(arms) {
    const label = Math.round(arms * 100) + " %";
    assert.deepEqual(await wall.locator("[data-arm] output").allTextContents(), [label, label]);
  }
  // The HUD polls the simulation independently of the wall's animation loop.
  async function waitForArmFloor(arms) {
    await page.waitForFunction(floor => {
      const gauges = document.querySelectorAll("#prairie-climb [data-arm] output");
      const load = document.querySelector("#prairie-climb .pc-load");
      return load?.style.getPropertyValue("--expedition") === floor + "%" &&
        gauges.length === 2 && [...gauges].every(gauge => parseInt(gauge.value, 10) >= floor);
    }, Math.round(arms * 100));
  }
  async function choices(label) {
    await page.waitForFunction(text => document.querySelector("#av-goal")?.textContent.includes(text), label);
    await page.mouse.move(30, 50); // Reveal the controls after panorama mode.
    await press("#av-goal");
    await page.locator("#av-wall[open]").waitFor();
  }
  async function finishAt(anchor) {
    let status;
    for (let i = 0; i < 20; i++) {
      status = await step(page, 60);
      if (status.rock.action === "rest" || status.paused) break;
    }
    assert.equal(status.rock.action, "rest");
    assert.deepEqual(status.position, anchor.slice(0, 2));
    return status.rock;
  }
  await boot(page, mobile, rain, map);
  const initial = await step(page, 5);
  if (!mobile && !rain) {
    await page.keyboard.press("Space");
    await step(page, 5);
    const menu = page.locator("#av-idle[open]");
    await menu.waitFor();
    assert.ok((await step(page)).paused);
    await page.keyboard.press("b");
    assert.equal(await page.locator("#av-dialog[open]").count(), 0);
    await menu.getByRole("button", { name: "Reprendre" }).press("Enter");
    await menu.waitFor({ state: "hidden" });
    assert.ok(!(await step(page)).paused);
  }
  assert.equal(initial.rock.id, "prairie");
  assert.equal(initial.weather.snowing, false);
  assert.equal(initial.weather.freshSnow, false);
  assert.equal(initial.weather.wet, rain);
  assert.ok(rain ? initial.weather.precipMmH > 2.5 : initial.weather.precipMmH === 0);
  await choices("Grimper");
  const surface = rain ? /Rocher trempé/ : /Rocher sec/;
  assert.match(await page.locator("#av-wall [data-pitch-surface]").textContent(), surface);
  assert.equal(await page.locator("#av-wall [data-pitch-fatigue]").innerText(), mobile ? "35 %" : "0 %");
  assert.ok(await page.locator("[data-rock=climb]").isVisible());
  // The first wall can still be waiting for terrain initialization in CI.
  await press("[data-manual-pitch]", { timeout: 180_000 });
  await wall.locator("canvas").waitFor();
  assert.match(await wall.locator(".pc-route small").textContent(), surface);
  const ready = await step(page, 12);
  assert.equal(ready.rock.manual, true);
  assert.deepEqual(ready.position, initial.position);
  assert.equal(Math.round(ready.arms * 100), mobile ? 35 : 0);
  await checkStartingArms(ready.arms);
  if (mobile) {
    // Neither rest nor a transfer to the other arm can erase expedition fatigue.
    await press("#prairie-climb [data-arm=lh]");
    await checkStartingArms(ready.arms);
    assert.equal((await step(page)).arms, ready.arms);
    // The canvas extends behind the HUD. Tap the first hold at 390 × 774.
    await wall.locator("canvas").tap({ position: { x: 148, y: 218 } });
  } else {
    // The pinch next to the first hint stays reachable even in the rain.
    await page.keyboard.press("ArrowRight");
    const tip = await wall.locator(".pc-tip").textContent();
    assert.match(tip, /pince/);
    assert.equal(tip.includes("Prise glissante"), rain);
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
  }
  const first = await step(page, 30);
  assert.equal(first.rock.action, "climb");
  // The actual ground at the approach determines the first pitch length.
  if (map) assert.equal(first.rock.pitch.length, reference, "Même longueur en carte et en 3D");
  assert.notDeepEqual(first.position, initial.position);
  assert.ok(Math.round(first.arms * 100) > Math.round(ready.arms * 100));
  await waitForArmFloor(first.arms);
  assert.deepEqual((await step(page, 12)).position, first.position);
  if (mobile) {
    // The rain stops while hanging on the first hold. The rock remains wet.
    await page.clock.setFixedTime(new Date("2026-12-25T07:40:00Z"));
    const afterRain = await step(page, 12);
    assert.equal(afterRain.weather.precipMmH, 0);
    assert.equal(afterRain.weather.wet, true);
    await wall.locator(".pc-route small", { hasText: "Rocher humide" }).waitFor();
    assert.deepEqual(afterRain.position, first.position);
    assert.equal(afterRain.arms, first.arms);
    await press("#prairie-climb [data-op=leave]");
    await press("#prairie-climb [data-op=exit]");
    assert.equal((await step(page)).paused, true);
    assert.ok(await page.evaluate(() => {
      if (!command("save-adventure").ok) return false;
      command("leave-adventure");
      return command("join-adventure").joined;
    }));
    const resumed = await step(page);
    assert.deepEqual(resumed.position, first.position);
    assert.equal(resumed.arms, first.arms);
    assert.equal(resumed.rock.action, "climb");
    assert.ok(!resumed.rock.manual);
    assert.equal(await wall.count(), 0);
    return;
  }
  for (let i = 0; i < 64 && !await wall.locator(".pc-overlay").isVisible(); i++) {
    await press("#prairie-climb [data-op=hint]");
    await page.keyboard.press("Enter");
    const progress = await step(page, 10);
    if (i + 2 === 16) {
      // Remove the local pump. Gesture fatigue alone could otherwise mask a stale HUD.
      await press("#prairie-climb [data-arm=lh]");
      await waitForArmFloor(progress.arms);
    }
  }
  assert.match(await wall.locator(".pc-overlay").innerText(), /enchaînée/);
  // Let the simulation catch up to the last hold. The reference elevation
  // changes the pitch length in Eco, and wet rock takes longer to climb.
  let pending = await step(page, 90);
  for (let i = 0; i < 30 && pending.rock?.pitch?.left > 0.05 * pending.rock.pitch.length; i++) {
    pending = await step(page, 5);
  }
  assert.equal(pending.rock.action, "climb");
  assert.ok(pending.rock.pitch.left <= 0.05 * pending.rock.pitch.length);
  assert.ok(pending.rock.manual && pending.rock.pitch.left > 0);
  assert.deepEqual((await step(page, 15)).position, pending.position);
  await press("#prairie-climb [data-op=exit]");
  const summit = await finishAt(top);
  assert.equal(summit.section, summit.total);
  await choices("Sommet");
  assert.equal(await page.locator("[data-manual-pitch]").count(), 0);
  await press("[data-rock=rappel]");
  assert.equal((await step(page, 8)).rock.action, "rappel");
  assert.equal((await finishAt(foot)).section, 0);

  // A new manual attempt starts with the load accumulated on the previous pitch.
  await choices("Grimper");
  await press("[data-manual-pitch]");
  await wall.locator("canvas").waitFor();
  const again = await step(page);
  assert.ok(again.arms > first.arms);
  await checkStartingArms(again.arms);
  await press("#prairie-climb [data-op=leave]");
  await press("#prairie-climb [data-op=exit]");

  // The same save must still be able to climb the ordinary pitch unaided.
  await choices("Grimper");
  await press("[data-rock=climb]");
  const classic = await step(page, 12);
  assert.equal(classic.rock.action, "climb");
  assert.ok(!classic.rock.manual);
  assert.equal(await wall.count(), 0);
  await finishAt(top);
  return first.rock.pitch.length;
}

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--enable-unsafe-webgpu", "--enable-unsafe-swiftshader"],
});
try {
  for (const mobile of [false, true]) {
    const viewport = mobile ? { width: 390, height: 844 } : { width: 1360, height: 800 };
    const page = await browser.newPage({ viewport, hasTouch: mobile, isMobile: mobile, serviceWorkers: "block" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await walkWithPoles(page, mobile);
    await afterMeal(page, mobile);
    assert.deepEqual(errors, []);
    await page.close();
    console.log("OK · marche avec GPS et bâtons, digestion après " + (mobile ? "mise en veille" : "réouverture"));
  }
  const phone = await browser.newPage({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });
  const phoneErrors = [];
  phone.on("pageerror", error => phoneErrors.push(error.message));
  await firstWalk(phone);
  assert.deepEqual(phoneErrors, []);
  await phone.close();
  console.log("OK · première marche, objectif, pause tactile, stockage refusé, reprise et fin de sortie");
  const hut = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    reducedMotion: "reduce", serviceWorkers: "block" });
  hut.on("pageerror", error => phoneErrors.push(error.message));
  await refuge(hut);
  assert.deepEqual(phoneErrors, []);
  await hut.close();
  console.log("OK · gardien, coffre, kits, tenue avant départ et deux nuits au refuge");
  const desktop = await browser.newPage({ viewport: { width: 970, height: 660 }, serviceWorkers: "block" });
  const desktopErrors = [];
  desktop.on("pageerror", error => desktopErrors.push(error.message));
  await effortAndRescue(desktop);
  assert.deepEqual(desktopErrors, []);
  await desktop.close();
  console.log("OK · aperçu d’effort, secours volontaire, bilan et préparation du prochain itinéraire");
  let reference;
  for (const [mobile, rain, map = false] of [[false, false], [false, true], [false, true, true], [true, true]]) {
    const viewport = mobile ? { width: 390, height: 774 } : { width: 970, height: 660 };
    const page = await browser.newPage({ viewport, hasTouch: mobile, isMobile: mobile, serviceWorkers: "block" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const length = await play(page, mobile, rain, map, reference);
    if (rain && !map && !mobile) reference = length;
    assert.deepEqual(errors, []);
    await page.close();
    console.log(map ? "OK · même paroi et même progression en carte 2D sous la pluie"
      : mobile ? "OK · geste tactile sous la pluie, éclaircie en paroi, fatigue et reprise"
      : `OK · ${rain ? "pluie" : "sec"}, progression, sommet, rappel, fatigue au départ suivant et montée classique`);
  }
  let ascent;
  for (const [kit, down, mobile, quality] of [
    [false, false, false, "eco"], [true, false, false, "eco"],
    [true, false, false, "high"], [true, true, true, "balanced"],
  ]) {
    const page = await browser.newPage({ viewport: mobile ? { width: 390, height: 844 } : { width: 970, height: 660 },
      hasTouch: mobile, isMobile: mobile, serviceWorkers: "block" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const result = await rockFace(page, { kit, down, mobile, quality });
    assert.deepEqual(errors, []);
    if (kit && !down) {
      if (ascent) assert.ok(Math.abs(ascent.up - result.up) < 0.01);
      ascent = result;
    }
    await page.close();
  }
  console.log("OK · rocher hors voie, kit, montée, désescalade et dénivelé selon la qualité");
} finally {
  await browser.close();
}
