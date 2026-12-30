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
    await press(page.locator("#solo-live [data-pane=stats]"));
    await press(page.locator("#solo-live [data-h=effort]"));
    await page.locator("#rh-calculation h3").waitFor();
    await press(button("Pause"));
    await button("Reprendre").waitFor();
    assert.ok(await page.locator("#rh-calculation #rh-factors").isVisible());
    await press(button("Reprendre"));
    await button("Pause").waitFor();
    assert.ok(await page.locator("#rh-calculation #rh-factors").isVisible());
    await page.keyboard.press("Escape");
    await page.locator("#rh-explain").waitFor({ state: "hidden" });
    await press(button("Pause"));
    await button("Reprendre").waitFor();
    const before = await page.evaluate(hud);
    assert.equal(before.demo, false);
    await page.locator("#solo-live .solo-save").filter({ hasText: "Reprise enregistrée" }).waitFor();
    assert.equal(await page.evaluate(saved), before.time);
    // The persistent pause actions must not intercept taps on the map or sound.
    const sizes = mobile ? [[568, 320], [667, 375], [375, 667]] : [[1024, 768], [1280, 800]];
    const controls = page.locator("#solo-live :is([data-map-control], [data-sound], [data-solo]):visible");
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      for (const pane of ["run", "stats", "aid", "journal", ...(mobile ? ["map"] : [])]) {
        await press(page.locator(`#solo-live [data-pane=${pane}]`));
        const mapVisible = width > height || pane === "run" || pane === "map";
        assert.equal(await controls.count(), mapVisible ? 7 : 3);
        const blocked = await controls.evaluateAll(buttons => buttons.filter(button => {
          const { x, y, width, height } = button.getBoundingClientRect();
          return !button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
        }).map(button => button.getAttribute("aria-label") || button.textContent));
        assert.deepEqual(blocked, [], `${width} × ${height} · ${pane}`);
      }
    }
    assert.equal((await page.evaluate(hud)).time, before.time);
    // A stale IndexedDB completion may arrive after a different run has started.
    const stale = await page.evaluate(seconds => JSON.parse(window.pyren3dCourse(JSON.stringify({
      action: "solo-suspend", runId: "previous", seconds,
    }))), before.time);
    assert.ok(stale.error);
    assert.equal((await page.evaluate(hud)).runId, before.runId);
    console.log("Saved", mobile ? "mobile" : "desktop", before.name, before.time);
    if (mobile) {
      await press(button("Sauvegarder et quitter"));
      await page.waitForURL("**/#accueil");
      assert.equal(await page.locator("#sortie-bilan").isVisible(), false);
    } else {
      // Aborting after put() must preserve both the running game and the
      // previous save. A successful request alone does not mean a commit.
      await page.evaluate(() => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (...args) {
          const result = put.apply(this, args);
          if (this.name === "outings") {
            IDBObjectStore.prototype.put = put;
            this.transaction.abort();
          }
          return result;
        };
      });
      await press(button("Sauvegarder et quitter"));
      await page.locator("#solo-live .solo-save[data-error]").waitFor();
      assert.equal((await page.evaluate(hud)).paused, true);
      assert.equal(await page.evaluate(saved), before.time);
      await page.reload();
    }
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
    await press(button("Reprendre la course"));
    await page.waitForFunction(t => JSON.parse(window.pyren3dCourse('{"action":"hud-now"}')).time > t, before.time);
    if (mobile) await press(page.locator("#solo-live [data-h=home]"));
    else {
      await press(button("Pause"));
      await press(button("Terminer la sortie et voir le bilan"));
    }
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
