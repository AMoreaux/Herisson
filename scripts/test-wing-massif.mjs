// Exercise the real Trunk artifacts and terrain, with no network or account.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const dist = resolve(process.argv[2] ?? fileURLToPath(new URL("../crates/pyren3d-viewer/dist", import.meta.url)));
const html = await readFile(join(dist, "index.html"), "utf8");
const [, js, wasm] = html.match(/await start\("([^"]+)", "([^"]+)"\)/);

const map = process.env.WING_MAP === "1";
let wallTime = Date.parse("2026-12-21T01:20:00Z");

async function boot(page, mobile, hut = mobile) {
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    const file = decodeURIComponent(url.pathname.slice(1));
    if (url.origin !== "http://localhost" || file.includes("..")) return route.abort();
    if (!file) return route.fulfill({
      contentType: "text/html", body: html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ""),
    });
    return route.fulfill({ path: join(dist, file) }).catch(() => route.abort());
  });
  await page.clock.setFixedTime(new Date(wallTime));
  await page.goto("http://localhost/?qualite=eco" + (map ? "&rendu=2d" : "") + (hut ? "#aventure" : "#parapente"));
  await page.evaluate(async ({ js, wasm, mobile, map, hut }) => {
    // As in test-escalade-aventure, use an offscreen surface. Headless
    // SwiftShader cannot present thousands of frames within one JS task.
    if (!map) {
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
      document.querySelector("#viewport").style.cssText = "width:160px!important;height:110px!important";
    }
    document.body.hidden = false;
    document.body.dataset.account = "wing-fixture";
    localStorage.setItem("pyren3d.landscape", "diorama");
    if (mobile) {
      if (hut) document.body.dataset.adventureOnly = "";
      (await import("./mobile.js")).installMobile();
    }
    window.pyren3dAssetUrl = path => path;
    // Drive the same RAF callback as the game, regardless of host speed.
    window.pyren3dStartFrames = frame => {
      let now = performance.now();
      window.step = (count = 1) => {
        for (let i = 0; i < count; i++) frame(now += 100);
      };
    };
    await import("./hud.js");
    await import("./faune.js");
    const bindings = await import(js);
    const instance = await bindings.default({ module_or_path: await fetch(wasm) });
    dispatchEvent(new CustomEvent("TrunkApplicationStarted", { detail: { wasm: instance } }));
  }, { js, wasm, mobile, map, hut });
  await page.waitForFunction(() => (window.step && window.pyren3dCourse) || !document.querySelector("#fatal").hidden);
  assert.equal(await page.locator("#fatal").isVisible(), false);
  await page.evaluate(hut => {
    window.command = (action, options = {}) => {
      const result = JSON.parse(window.pyren3dCourse(JSON.stringify({ action, ...options })));
      if (result.error) throw Error(result.error);
      return result;
    };
    window.wing = (command, data) => window.command("wing-school", { command, ...data });
    if (hut) {
      // The guard lends the kit at the Hospice. A new player owns no wing.
      const save = JSON.parse(command("new-adventure", { avatar: { name: "Test" } }).payload);
      const door = { x: 3262.4761, y: 6785.7439 };
      Object.assign(save.runner, door);
      Object.assign(save.simulation.origin, door);
      Object.assign(save.book, { indoors: true, shelter: "refuge:way/63820853" });
      const payload = JSON.stringify(save);
      if (!command("validate-adventure", { payload }).valid) throw Error("Invalid test save");
      const key = "pyren3d.aventure.v1." + document.body.dataset.account;
      localStorage.setItem(key, payload);
      document.body.dataset.adventure = "";
      if (!command("join-adventure").joined) throw Error("Could not join Aventure");
      window.checkpoint = () => {
        command("save-adventure");
        const { runner, pack, book, stats } = JSON.parse(localStorage.getItem(key));
        return { runner, pack, book, stats };
      };
    }
    step(3);
  }, hut);
}

async function launch(page, site) {
  await page.evaluate(site => wing("select", { site }), site);
  await page.waitForFunction(() => {
    step();
    return !wing("check").blocked;
  });
  // Refresh the viewer's weather diagnostic, independently of flight time.
  await page.clock.setFixedTime(new Date(wallTime += 1000));
  const result = await page.evaluate(() => {
    step();
    return wing("launch");
  });
  assert.equal(result.sites.length, 3);
  assert.equal(result.flight.phase, "inflating");
  assert.equal(result.flight.canopy.pressure, 0);
  assert.ok(result.range > 1000 && Number.isFinite(result.target.altitude));
  assert.ok(result.target.altitude < result.flight.position[2]);
  assert.ok(Number.isFinite(result.temperature.air) && Number.isFinite(result.temperature.felt));
  const scene = await page.evaluate(() => JSON.parse(window.pyren3dMeteoInfo()));
  assert.equal(scene.source, "adventure");
  assert.equal(scene.sceneMinute, Math.floor(scene.raw.time / 60));
  assert.equal(scene.conditions.tC, result.temperature.air);
  assert.equal(await page.locator("body").getAttribute("data-habillage"), "photo");
  const fill = await page.evaluate(() => {
    step(10);
    return wing("state").flight.canopy;
  });
  assert.ok(fill.pressure > .2 && fill.pressure < .8);
  assert.ok(fill.rise > 0 && fill.rise < .8);
  assert.deepEqual(fill.cells.map(side => side.length), [22, 22]);
  for (const half of fill.cells) assert.ok(half[0].pressure > half.at(-1).pressure);
  await page.evaluate(() => step(79));
  await page.clock.setFixedTime(new Date(wallTime += 1000));
  const { flight, weather } = await page.evaluate(() => {
    step();
    return { flight: wing("state").flight, weather: JSON.parse(window.pyren3dMeteoInfo()) };
  });
  assert.equal(weather.raw.time - scene.raw.time, Math.floor(flight.elapsedS));
  assert.equal(flight.phase, "flying");
  assert.ok(flight.canopy.pressure > .9);
  assert.equal(flight.canopy.rise, 1);
  assert.ok(flight.clearanceM > 3 && flight.groundspeedMps > 0);
  assert.notDeepEqual(flight.position, result.flight.position);
  assert.notEqual(flight.flow.windMps, result.flight.flow.windMps);
  return result;
}

async function planFlight(page, button) {
  await button("choose").tap();
  const picker = page.locator("#massif-flight .wing-picker canvas");
  await picker.waitFor();
  await page.waitForFunction(() => document.querySelector(".wing-picker canvas").width !== 300);
  const rect = await picker.boundingBox();
  await picker.tap({ position: { x: rect.width * .37, y: rect.height * .55 } });
  const point = await page.evaluate(() => wing("check"));
  assert.ok(point.custom && !point.target);
  await page.locator("#wing-clock").fill("02:30");
  const night = await page.evaluate(() => wing("check"));
  assert.deepEqual(night.point, point.point);
  assert.equal(night.minute, 150);
  assert.match(night.blocked, /Lumière/);
  assert.ok(await button("launch").isDisabled());
  assert.ok(await button("near").isHidden());
  await assert.rejects(page.evaluate(() => wing("launch")), /conditions/);

  await button("restore").tap();
  const slider = page.locator("#massif-flight [data-timeline]");
  await slider.focus();
  await slider.press("ArrowRight");
  assert.equal(await page.locator("#wing-clock").inputValue(), "11:01");
  assert.equal(await page.evaluate(() => wing("check").minute), 661);
  await button("sunrise").tap();
  await button("zoom-in").tap();
  await picker.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press("Shift+ArrowRight");
  await page.clock.setFixedTime(new Date(wallTime += 1000));
  const dawn = await page.evaluate(() => {
    step();
    return { ...wing("check"), scene: JSON.parse(pyren3dMeteoInfo()) };
  });
  assert.equal(dawn.minute, dawn.sunrise);
  assert.equal(dawn.minute, 382);
  assert.equal(dawn.scene.raw.time, Date.parse("2026-06-27T04:22:00Z") / 1000);
  assert.deepEqual(dawn.point, { x: 2787, y: 1153 });
  assert.equal(dawn.flight.headingDeg, dawn.heading);
  assert.ok(!dawn.target && !dawn.blocked);
  await button("sunset").tap();
  const dusk = await page.evaluate(() => wing("check"));
  assert.deepEqual(dusk.point, dawn.point);
  assert.equal(dusk.minute, dusk.sunset);
  assert.equal(await page.locator("#wing-clock").inputValue(), "21:39");
  assert.notEqual(dusk.flow.windMps, dawn.flow.windMps);
  await button("launch").tap();
  await page.evaluate(() => step(90));
  assert.equal(await page.evaluate(() => wing("state").flight.phase), "flying");
  await button("pause").tap();
  await button("retry").tap();
  assert.equal(await page.evaluate(() => wing("check").minute), dusk.minute);
  assert.deepEqual(await page.evaluate(() => wing("check").point), dawn.point);
  console.log("OK départ libre, nuit, lever et coucher", map ? "2D" : "WebGPU");
}

// The mobile walking HUD normally requests a map on the first frame.
// Launch directly, since switching sites would reset the chase camera.
async function firstFlight(page) {
  await boot(page, true, false);
  await page.evaluate(async () => {
    const { mountMassifFlight } = await import("./adventure-paraglider.js");
    const dispose = mountMassifFlight(document.body, { onExit: () => dispose() });
  });
  const button = id => page.locator('#massif-flight [data-do="' + id + '"]:visible').first();
  await page.waitForFunction(() => {
    step();
    return document.querySelector("#massif-flight [data-do=launch]:enabled");
  });
  await button("launch").tap();
  await page.evaluate(() => step(90));
  await page.locator("#massif-flight [data-pilot]:visible").waitFor();
  assert.equal(await page.evaluate(() => JSON.parse(pyren3dTrailInfo()).view), "chase");
  const chart = page.locator("#massif-flight .wing-map");
  if (!map) await button("map").tap();
  assert.ok(await chart.isVisible());
  if (!map) {
    await page.keyboard.press("m");
    assert.ok(await chart.isHidden());
    await button("camera").tap();
    assert.ok(await page.evaluate(() => wing("state").eyes));
  }
  await button("pause").tap();
  assert.ok(await page.evaluate(() => wing("state").paused));
  await button("pause").tap();
  await page.keyboard.down("ArrowLeft");
  await page.evaluate(() => step(8));
  await page.keyboard.up("ArrowLeft");
  assert.ok(await page.evaluate(() => wing("state").flight.bankDeg < -5));
  await button("pause").tap();
  await button("retry").tap();
  await planFlight(page, button);
  await button("close").tap();
  assert.equal(await page.locator("#massif-flight").count(), 0);
  if (!map) {
    // A fatal WebGPU abort must leave the restart button accessible even
    // when the game is inside a modal over the rest of the page.
    await page.evaluate(async () => {
      const { installRenderRecovery } = await import("./startup.js");
      const { mountMassifFlight } = await import("./adventure-paraglider.js");
      installRenderRecovery(window);
      mountMassifFlight(document.body, {});
      window.dispatchEvent(new Event("pyren3d-render-aborted"));
    });
    const restart = page.locator("#retry-map");
    assert.ok(await restart.evaluate(button => button === document.activeElement));
    await page.keyboard.press("Escape");
    await restart.tap({ trial: true });
  }
  console.log("OK premier décollage depuis l’accueil mobile", map ? "2D" : "WebGPU");
}

async function test(page, mobile) {
  await boot(page, mobile);
  assert.equal(await page.locator("body").getAttribute("data-habillage"), "cretes");
  const initial = mobile && await page.evaluate(() => checkpoint());
  if (mobile) assert.equal(initial.book.indoors, true);
  await launch(page, 1);
  const { before, paused, turn, released, reserve } = await page.evaluate(() => {
    const before = wing("state");
    wing("pause");
    step(5);
    const paused = wing("state");
    wing("pause");
    wing("camera");
    wing("steer", { turn: 1 });
    step(8);
    const turn = wing("state");
    wing("steer", { turn: 0 });
    step(2);
    const released = wing("state");
    wing("reserve");
    step(7);
    return { before, paused, turn, released, reserve: wing("state") };
  });
  assert.equal(paused.paused, true);
  assert.deepEqual(paused.flight, before.flight);
  assert.notEqual(turn.eyes, before.eyes);
  assert.ok(turn.flight.bankDeg > 5);
  assert.ok(turn.flight.canopy.rightBrake > .9 && turn.flight.canopy.leftBrake === 0);
  assert.ok(turn.flight.canopy.rightPressure < turn.flight.canopy.leftPressure);
  assert.ok(turn.flight.canopy.rollRate > 0);
  assert.ok(released.flight.canopy.rightBrake < .2);
  assert.ok(released.flight.bankDeg > turn.flight.bankDeg);
  assert.equal(reserve.flight.canopy.pressure, 0);
  assert.ok(reserve.flight.reserve && reserve.flight.reserveInflation > 0);
  await page.evaluate(() => wing("close"));
  await assert.rejects(page.evaluate(() => {
    wing("select", { site: 0, point: { x: 450, y: 3697 }, moment: "sunset" });
    return wing("near");
  }), /Aucun départ/);
  const blocked = await page.evaluate(() => {
    const selection = wing("select", { site: 0, point: { x: 2935, y: 1037 }, moment: "sunset" });
    const nearby = wing("near");
    const previous = wing("check");
    const proposed = wing("select", { site: 0, point: nearby.point, minute: previous.minute });
    return { selection, previous, proposed };
  });
  assert.ok(blocked.selection.blocked && blocked.selection.canSearch);
  assert.deepEqual(blocked.previous.point, blocked.selection.point);
  assert.ok(!blocked.proposed.blocked && blocked.proposed.flight);
  assert.equal(blocked.proposed.minute, blocked.selection.minute);
  assert.notDeepEqual(blocked.proposed.point, blocked.previous.point);
  for (const invalid of [{ point: { x: 1e6, y: 10 } }, { point: {} }, { minute: -1 }, { minute: 1440 }]) {
    await assert.rejects(page.evaluate(data => wing("select", { site: 0, ...data }), invalid), /massif|invalide/);
  }
  await page.evaluate(() => wing("close"));
  await launch(page, 2);
  assert.equal(await page.evaluate(() => {
    wing("cancel");
    const result = wing("state");
    wing("close");
    return result.message;
  }), "Vol interrompu");
  const { target } = await launch(page, 0);
  const landing = await page.evaluate(() => {
    let braking = false;
    for (let i = 0; i < 1800; i++) {
      const state = wing("state");
      if (!state.flight) return state;
      if (!braking && state.flight.clearanceM <= 1.5) {
        wing("steer", { brake: 1 });
        braking = true;
      }
      step();
    }
    throw Error("Flight took longer than 180 seconds");
  });
  assert.equal(landing.message, "Posé en douceur");
  assert.ok(landing.summary.distanceM > 1000 && landing.summary.elapsedS > 120);
  const [x, y] = landing.summary.track.at(-1);
  assert.ok(Math.hypot(x - target.x, y - target.y) < 50);
  await page.evaluate(() => wing("close"));
  // Take this snapshot before another frame advances the expedition clock.
  if (mobile) assert.deepEqual(await page.evaluate(() => checkpoint()), initial);
  await page.evaluate(() => step());
  assert.equal(await page.locator("body").getAttribute("data-habillage"), "cretes");
  assert.equal(await page.evaluate(() => localStorage.getItem("pyren3d.landscape")), "diorama");
  assert.equal(await page.locator("#viewport").getAttribute("data-backend"), map ? "2d" : "webgpu");
  console.log("OK", mobile ? "téléphone au refuge" : "ordinateur", map ? "2D" : "WebGPU hors écran",
    Math.round(landing.summary.distanceM), "m");
}

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--enable-unsafe-webgpu", "--enable-unsafe-swiftshader"],
});
try {
  for (const mode of ["home", "hut", "desktop"]) {
    const mobile = mode !== "desktop";
    const viewport = mobile ? { width: 390, height: 774 } : { width: 970, height: 660 };
    const page = await browser.newPage({ viewport, hasTouch: mobile, isMobile: mobile, serviceWorkers: "block" });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(15000);
    if (mode === "home") await firstFlight(page);
    else await test(page, mobile);
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
}
