// Isolate the browser controls from WebGPU. The flight model has Rust tests.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  for (const [width, height] of [[1280,720], [360,740], [640,360]]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 1000 });
    page.setDefaultTimeout(6000);
    await page.route("**/*", async route => {
      const file = new URL(route.request().url()).pathname.slice(1);
      if (!file) return route.fulfill({ contentType: "text/html",
        body: '<link rel="stylesheet" href="adventure.css"><body data-adventure>' });
      if (!["adventure.css", "adventure-paraglider.js"].includes(file)) return route.abort();
      await route.fulfill({
        contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
        body: await readFile(new URL("../crates/pyren3d-viewer/" + file, import.meta.url)),
      });
    });
    await page.goto("https://game.test/");
    await page.evaluate(async () => {
      const { mountParaglider } = await import("./adventure-paraglider.js");
      const state = { wind: 14, from: 0, gust: 19, grade: 32, paused: false };
      window.readings = state;
      window.panel = mountParaglider((op, { command, heading = 345, turn, brake }) => {
        if (op !== "paraglider") throw Error("Unexpected command");
        if (command === "check") return { ...state, heading: heading % 360, blocked: heading % 360 !== 0 && "Vent traversier" };
        if (command === "launch") state.flight = { headingDeg: 0, position: [1,2,1830], clearanceM: 120,
          airspeedMps: 10, groundspeedMps: 7, sinkMps: 1.1, inflation: 0.3, phase: "inflating" };
        if (command === "cancel") Object.assign(state, { flight: null, message: "Interrompu" });
        if (command === "steer") Object.assign(state, { turn, brake });
        if (command === "camera") state.eyes = !state.eyes;
        if (command === "pause") state.paused = !state.paused;
        return state;
      });
      window.panel.open();
    });
    const button = name => page.locator('[data-do="' + name + '"]:visible');
    assert.ok(await button("launch").isDisabled());
    await button("right").click();
    assert.ok(await button("launch").isEnabled());
    await button("launch").click();
    await button("cancel").click();
    await button("close").click();
    await page.evaluate(() => window.panel.open());
    await button("right").click();
    await button("launch").click();
    await page.evaluate(() => { readings.flight.phase = "flying"; });
    const left = page.getByLabel("Virer à gauche");
    await left.waitFor();
    assert.ok(await page.evaluate(() => {
      const panel = document.getElementById("av-wing");
      return panel.scrollWidth <= innerWidth && panel.scrollHeight <= innerHeight;
    }));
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
    await page.keyboard.press("Space");
    assert.ok(await page.evaluate(() => readings.paused));
    await button("pause").click();
    await page.evaluate(() => Object.assign(readings, { flight: null, message: "Posé" }));
    await page.getByText("Posé", { exact: true }).waitFor();
    await button("close").click();
    console.log("Parapente OK", width, height);
    await page.close();
  }
} finally {
  await browser.close();
}
