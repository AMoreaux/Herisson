// Restart a real solo run in the same browser with an isolated local profile.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { origin, routes, userId } from "./game-fixture.mjs";

const browser = await chromium.launch({ args: ["--disable-gpu"] });
try {
  for (const mobile of [false, true]) {
    const page = await browser.newPage({
      viewport: mobile ? { width: 375, height: 667 } : { width: 1280, height: 800 },
      isMobile: mobile, hasTouch: mobile, serviceWorkers: "block", locale: "fr-FR",
    });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("crash", () => errors.push("Chromium crashed"));
    page.on("dialog", dialog => dialog.type() === "beforeunload" ? dialog.accept() : dialog.dismiss());
    page.setDefaultTimeout(90000);
    await page.route("**/*", routes);
    await page.addInitScript(id => {
      Object.defineProperty(navigator, "gpu", { value: undefined });
      localStorage.setItem("pyren3d.profil.v1." + id, JSON.stringify({
        mass_kg: 68, vo2max: 52, hr_max: 186, hr_rest: 50, age: null, threshold_hr: null,
        threshold_pace_s_per_km: null, carbs: "normal", carb_stock_g: null,
        vo2max_estimated: false, hr_max_estimated: false, v: 1,
      }));
    }, userId);
    const press = locator => mobile ? locator.tap() : locator.click();
    const button = name => page.getByRole("button", { name, exact: true });
    const hud = () => JSON.parse(window.pyren3dCourse('{"action":"hud-now"}'));
    const saved = () => import("./solo-recovery.js").then(async m => (await m.savedSolo())?.checkpoint?.seconds ?? null);
    await page.goto(origin + "/#accueil");
    const render = page.locator(".hm-modes select");
    await render.selectOption("2d");
    await page.reload();
    await render.waitFor();
    assert.equal(await render.inputValue(), "2d");
    assert.match(await page.locator(".hm-story").innerText(), /3D requise/);
    await press(page.locator(".hm-story"));
    await page.locator("#map-alternative").waitFor();
    await page.goto(origin + "/#course/venasque");
    await press(button("Mon sac").first());
    await press(page.getByText("Kit léger", { exact: true }).first());
    await press(button("Départ").first());
    await press(page.locator("#course [data-do=launch]:enabled"));
    await page.locator("#solo-live").waitFor();
    await page.waitForFunction(() => JSON.parse(window.pyren3dCourse('{"action":"hud-now"}')).time > 2);
    await press(button("Pause"));
    await button("Reprendre").waitFor();
    const before = await page.evaluate(hud);
    assert.equal(before.demo, false);
    await page.locator("#solo-live .solo-save").filter({ hasText: "Reprise enregistrée" }).waitFor();
    assert.equal(await page.evaluate(saved), before.time);
    console.log("Saved", mobile ? "mobile" : "desktop", before.name, before.time);
    await page.reload();
    const banner = page.locator(".solo-resume");
    await banner.waitFor();
    assert.match(await banner.innerText(), /Vénasque/i);
    assert.equal(await page.evaluate(() => document.querySelector("#home").scrollWidth <= innerWidth), true);
    await press(banner.getByRole("button", { name: "Effacer" }));
    await press(banner.getByRole("link", { name: "Reprendre ma sortie" }));
    await button("Reprendre").waitFor();
    const restored = await page.evaluate(hud);
    assert.equal(restored.runId, before.runId);
    assert.equal(restored.paused, true);
    assert.equal(restored.time, before.time);
    assert.equal(restored.cursor, before.cursor);
    assert.equal(restored.length, before.length);
    await press(button("Reprendre"));
    await page.waitForFunction(t => JSON.parse(window.pyren3dCourse('{"action":"hud-now"}')).time > t, before.time);
    await press(page.locator("#solo-live [data-h=home]"));
    await press(page.locator('[data-so="guard-end"]'));
    await page.locator("#sortie-bilan").waitFor();
    for (let i = 0; i < 50 && await page.evaluate(saved) !== null; i++)
      await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(await page.evaluate(saved), null, "finished outing still available");
    assert.deepEqual(errors, []);
    console.log("Resumed in pause, continued and finished", mobile ? "mobile" : "desktop");
    await page.close();
  }
} finally {
  await browser.close();
}
