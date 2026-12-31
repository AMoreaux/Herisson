// Isolate the browser controls from WebGPU. The flight model has Rust tests.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { renderFlightLog } from "../crates/pyren3d-viewer/adventure-flight-log.js";

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  for (const [width, height] of [[1280,720], [360,740], [640,360], [320,480], [568,320]]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 1000 });
    page.setDefaultTimeout(6000);
    await page.route("**/*", async route => {
      const file = new URL(route.request().url()).pathname.slice(1);
      if (!file) return route.fulfill({ contentType: "text/html",
        body: '<link rel="stylesheet" href="adventure.css"><link rel="stylesheet" href="controls.css"><body data-adventure><input hidden id="master-volume" type="range" value="60">' });
      if (!["adventure.css", "controls.css", "adventure-ui.js", "adventure-time.js", "live-panel.js", "language.js", "course-ui.js", "adventure-paraglider.js", "master-audio.js", "sports/wing-audio.js", "sports/wing-nav.js", "sports/wing-map.js", "sports/wing-departure.js", "public-assets.js"].includes(file)) return route.abort();
      await route.fulfill({
        contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
        body: await readFile(new URL("../crates/pyren3d-viewer/" + file, import.meta.url)),
      });
    });
    await page.goto("https://game.test/");
    await page.evaluate(async () => {
      const { mountParaglider } = await import("./adventure-paraglider.js");
      window.tones = [];
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function(...args) {
        window.tones.push(this.frequency.value);
        start.apply(this, args);
      };
      const flow = { windMps: 4, windDirDeg: 0, thermalMps: 2.5, ridgeMps: .4, liftMps: 2.9, turbulence: .3 };
      const state = { wind: 14, from: 0, gust: 19, grade: 32, paused: false, flow, nearby: 2, reserves: 0, ticks: 0 };
      window.readings = state;
      window.panel = mountParaglider((op, { command, heading = 345, turn, brake }) => {
        if (op !== "paraglider") throw Error("Unexpected command");
        if (command === "state") state.ticks++;
        if (command === "check") return { ...state, heading: heading % 360, blocked: heading % 360 !== 0 && "Vent traversier" };
        if (command === "launch") state.flight = { headingDeg: 0, position: [1,2,1830], clearanceM: 120,
          airspeedMps: 10, groundspeedMps: 7, sinkMps: 1.1, inflation: 0.3, phase: "inflating",
          flow, reserve: false, reserveInflation: 0, stalled: false, stallRisk: 0, collapse: 0 };
        if (command === "cancel") Object.assign(state, { flight: null, message: "Interrompu" });
        if (command === "steer") Object.assign(state, { turn, brake });
        if (command === "camera") state.eyes = !state.eyes;
        if (command === "pause") state.paused = !state.paused;
        if (command === "reserve") {
          state.reserves++;
          state.flight.reserve = true;
          state.flight.reserveInflation = .45;
        }
        return state;
      });
      window.panel.open();
    });
    const button = name => page.locator('[data-do="' + name + '"]:visible');
    const assertFits = async () => assert.ok(await page.evaluate(() => {
      const panel = document.getElementById("av-wing");
      const cockpit = panel.querySelector(".wing-readings").getBoundingClientRect();
      const controls = panel.querySelector(".wing-pilot").getBoundingClientRect();
      return panel.scrollWidth <= innerWidth && panel.scrollHeight <= innerHeight &&
        cockpit.bottom < controls.top && controls.bottom <= innerHeight - 36 &&
        (innerWidth <= innerHeight || cockpit.bottom < innerHeight / 2);
    }), `Cockpit overflow at ${width} × ${height}`);
    const assertSilent = async () => {
      const [ticks, count] = await page.evaluate(() => [readings.ticks, tones.length]);
      await page.waitForFunction(t => readings.ticks >= t + 3, ticks);
      assert.equal(await page.evaluate(() => tones.length), count);
    };
    assert.ok(await button("launch").isDisabled());
    await page.getByText("Thermique +2,9 m/s · Turbulences faibles").waitFor();
    await button("right").click();
    assert.ok(await button("launch").isEnabled());
    const effects = page.locator("#wing-launch-effects");
    assert.ok(await effects.isVisible());
    assert.match(await effects.innerText(), /À l’atterrissage.*chrono à pied.*records d’endurance.*repars du décollage/);
    assert.ok(await button("launch").evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
    await button("controls").click();
    await page.getByText(/dans un rayon de 1 km/).waitFor();
    assert.ok(await page.locator(".wing-check").isHidden());
    await page.keyboard.press("Escape");
    assert.ok(await button("controls").evaluate(el => el === document.activeElement));
    await button("controls").click();
    await button("return").click();
    assert.ok(await button("launch").isEnabled());
    await button("launch").click();
    await page.keyboard.press("r");
    assert.equal(await page.evaluate(() => readings.reserves), 0);
    await button("cancel").click();
    assert.ok(await page.locator(".wing-summary").isHidden());
    await button("close").click();
    assert.ok(!await page.evaluate(() => window.panel.opened));
    await page.evaluate(() => window.panel.open());
    await button("right").click();
    await button("launch").click();
    await page.evaluate(() => { readings.flight.phase = "flying"; });
    const left = page.getByLabel("Virer à gauche");
    await left.waitFor();
    await assertFits();
    await page.getByText("2 pilotes à proximité").waitFor();
    const r = await left.boundingBox();
    await page.mouse.move(r.x + 10, r.y + 10);
    await page.mouse.down();
    await page.keyboard.down("ArrowDown");
    assert.deepEqual(await page.evaluate(() => [readings.turn, readings.brake]), [-1,1]);
    await page.mouse.move(10, 10);
    await page.mouse.up();
    await page.keyboard.up("ArrowDown");
    await page.waitForFunction(() => readings.turn === 0 && readings.brake === 0);
    if (width < 1000) await button("camera").tap();
    else await button("camera").click();
    assert.ok(await page.evaluate(() => readings.eyes));
    if (width < 1000) await button("map").tap();
    else await button("map").click();
    assert.ok(await page.locator(".wing-map").isVisible());
    await page.keyboard.press("m");
    assert.ok(await page.locator(".wing-map").isHidden());
    await page.keyboard.press("h");
    assert.ok(await button("sound").count() === 0);
    await page.keyboard.press("h");
    assert.ok(await button("sound").isVisible());
    assert.equal(await page.evaluate(() => tones.length), 0);
    await page.evaluate(() => { readings.flight.sinkMps = -1.5; });
    await page.getByText("+1,5 m/s", { exact: true }).waitFor();
    await page.waitForFunction(() => tones.length > 0);
    await page.keyboard.press("v");
    assert.equal(await button("sound").getAttribute("aria-pressed"), "false");
    assert.equal(await page.evaluate(() => localStorage.getItem("pyren3d.paraglider.vario")), "off");
    await assertSilent();
    if (width < 1000) await button("sound").tap();
    else await button("sound").click();
    await page.evaluate(() => { readings.flight.sinkMps = -4; });
    await page.waitForFunction(() => tones.at(-1) > tones[0]);
    await page.keyboard.down("ArrowLeft");
    await page.keyboard.press("Space");
    assert.ok(await page.evaluate(() => readings.paused));
    await page.keyboard.up("ArrowLeft");
    assert.equal(await page.evaluate(() => readings.turn), 0);
    assert.ok(await button("reserve").isDisabled());
    await page.keyboard.press("r");
    assert.equal(await page.evaluate(() => readings.reserves), 0);
    await button("camera").click();
    assert.ok(!await page.evaluate(() => readings.eyes));
    await assertSilent();
    if (width === 320) await page.evaluate(() => {
      AudioContext.prototype.createOscillator = () => { throw Error("Audio unavailable"); };
    });
    await button("pause").click();
    if (width === 320) await page.locator("[data-do=sound]").waitFor({ state: "hidden" });
    await page.evaluate(() => {
      Object.assign(readings.flight.flow, { thermalMps: 0, ridgeMps: 2.9, turbulence: .65 });
      Object.assign(readings.flight, { sinkMps: 12.2, headingDeg: 315, clearanceM: 1234 });
    });
    await page.getByText(/Risque de fermeture/).waitFor();
    await assertFits();
    await page.evaluate(() => { readings.flight.collapse = .6; });
    await page.getByText(/Contre à gauche/).waitFor();
    if (width < 1000) await button("reserve").tap();
    else await page.keyboard.press("r");
    await page.getByText("Ouverture du secours · 45 %").waitFor();
    await page.keyboard.press("r");
    assert.equal(await page.evaluate(() => readings.reserves), 1);
    assert.ok(await left.isDisabled());
    await page.evaluate(() => { readings.flight.reserveInflation = 1; });
    await page.getByText(/Secours ouvert/).waitFor();
    await page.evaluate(() => Object.assign(readings, {
      flight: null, message: "Atterrissage brutal · Blessure à soigner",
      summary: { distanceM: 1234, elapsedS: 83, maxAltitudeM: 1960,
        peakClimbMps: 4, bestThermalMps: 5.2, reserve: true, hard: true },
    }));
    await page.getByText(/Blessure à soigner/).waitFor();
    await page.getByText("1 min 23 s").waitFor();
    await page.getByText("Déployé").waitFor();
    assert.ok(await page.evaluate(() => window.panel.opened));
    await button("close").click();
    const flight = {
      startedS: 1800871200, distanceM: 1234, elapsedS: 83, maxAltitudeM: 1960,
      peakClimbMps: 4, bestThermalMps: 5.2, thermalGainM: 105, hikeAscentM: 380,
      track: [[3188, 6679, 1830, 0], [3221, 6750, 1960, 40], [3126, 6782, 1810, 83]],
      gps: [[0.6391, 42.672], [0.6395, 42.673], [0.6384, 42.674]],
    };
    const flightLog = {
      count: 2, totalM: 2468, longestM: 1234, highestM: 1960, strongestMps: 5.2,
      badges: ["landing"], recent: [flight, { ...flight, hard: true, reserve: true, impactMps: 5 }],
    };
    await page.evaluate(async html => {
      const { selectReading } = await import("./adventure-ui.js");
      const dialog = document.createElement("dialog");
      dialog.addEventListener("change", e => selectReading(e.target));
      dialog.className = "av-dialog";
      dialog.innerHTML = '<header>Carnet de vol</header><div class="av-scroll">' + html + '</div>';
      document.body.append(dialog);
      dialog.showModal();
    }, renderFlightLog({ flightLog, hikeAscent: 233 }));
    assert.ok(await page.evaluate(() => {
      const body = document.querySelector(".av-dialog .av-scroll");
      return body.clientWidth > 0 && body.scrollWidth <= body.clientWidth;
    }), "Journal overflow on " + width + " × " + height);
    const flightPicker = page.getByLabel("Vol à consulter");
    await flightPicker.focus();
    await flightPicker.selectOption("1");
    assert.ok(await flightPicker.evaluate(el => el === document.activeElement));
    await page.getByText(/Blessure · Secours déployé/).waitFor();
    assert.equal(await page.locator(".av-air-log details").count(), 0);
    assert.equal(await page.locator(".av-air-log .av-air-charts:visible").count(), 1);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.locator(".av-air-log a:visible").click(),
    ]);
    assert.equal(download.suggestedFilename(), "herisson-vol-simule-1.gpx");
    assert.match(await readFile(await download.path(), "utf8"), /<trkpt lat="42.672000" lon="0.639100">/);
    console.log("Parapente OK", width, height);
    await page.close();
  }
} finally {
  await browser.close();
}
