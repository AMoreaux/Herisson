import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "playwright";
import { sportButtons } from "../crates/pyren3d-viewer/sport-import.js";

const viewer = new URL("../crates/pyren3d-viewer/", import.meta.url);
const origin = "https://viewer.test";
const providers = [
  ["Strava", "strava", "assets/strava.svg"],
  ["COROS", "coros", "assets/coros.png"],
];

for (const engine of [chromium, webkit]) {
  test(engine.name() + " viewer controls", async t => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    // Serve only the local modules, catalogue and logos. No live authentication or game server.
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="home"></div>' });
      if (/^\/supabase\/functions\/_shared\/coros\/[\w-]+\.js$/.test(url.pathname)) {
        return route.fulfill({ path: fileURLToPath(new URL(".." + url.pathname, import.meta.url)) });
      }
      if (!/^\/(?:[\w-]+\.js|donnees\/[\w.-]+\.json|assets\/(?:app\/)?[\w-]+\.(?:png|svg))$/.test(url.pathname)) return route.abort();
      return route.fulfill({ path: fileURLToPath(new URL(url.pathname.slice(1), viewer)) });
    });
    const button = name => page.getByRole("button", { name, exact: true });

    await t.test("login offers sports services, bib scanning and email registration", async () => {
      await page.goto(origin);
      await page.evaluate(async () => {
        const { useClientForTests } = await import("./auth.js");
        useClientForTests({ auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange() {} } });
        Object.defineProperty(navigator, "mediaDevices", { value: undefined });
        const { start } = await import("./startup.js");
        await start();
      });
      for (const [name, provider] of providers) {
        const login = button("Continuer avec " + name);
        assert.equal(await login.getAttribute("data-sport"), "custom:" + provider);
        assert.ok(await login.isEnabled());
      }
      const scan = button("Scanner mon dossard");
      assert.equal(await scan.getAttribute("aria-haspopup"), "dialog");
      await scan.click();
      const dialog = page.getByRole("dialog", { name: "Scanner mon dossard" });
      assert.ok(await dialog.isVisible());
      await button("Fermer").click();
      assert.ok(await dialog.isHidden());
      const email = button("Continuer avec un e-mail");
      await email.click();
      assert.ok(await button("Se connecter").isVisible());
      await button("Créer un compte").click();
      assert.ok(await button("Créer mon compte").isVisible());
      await button("Retour").click();
      assert.ok(await email.isVisible());
    });

    await t.test("activity imports pair each accessible name with the right provider and local logo", async () => {
      await page.setContent(sportButtons());
      for (const [name, provider, logo] of providers) {
        const action = button(name);
        assert.equal(await action.getAttribute("data-provider"), provider);
        assert.equal(await action.locator("img").getAttribute("src"), logo);
      }
    });

    await t.test("photo poses, film controls and exit are usable on desktop and a phone", async () => {
      await page.goto(origin);
      await page.addStyleTag({ path: fileURLToPath(new URL("adventure.css", viewer)) });
      await page.evaluate(async () => {
        const { mountStudio } = await import("./adventure-studio.js");
        const canvas = document.createElement("canvas");
        document.body.append(canvas);
        const state = { active: true, duration: 12, cursor: null, playing: false, free: true, details: true };
        window.actions = [];
        const studio = mountStudio((op, options) => {
          if (op !== "cinema") throw new Error("Unexpected gameplay command");
          if (options.id !== "status") window.actions.push(options);
          if (options.id === "photo") Object.assign(state, { cursor: null, playing: false });
          if (options.id === "replay") Object.assign(state, { cursor: 0, playing: true });
          if (options.id === "director") Object.assign(state, {
            shot: options.shot, timelapse: options.timelapse, solarTime: options.timelapse ? "6 h 38" : null,
          });
          if (options.id === "toggle") state.playing = !state.playing;
          if (options.id === "seek") Object.assign(state, { cursor: options.time, playing: false });
          return { ...state };
        }, canvas);
        window.addEventListener("keydown", event => studio.key(event), true);
        window.openStudio = () => studio.open();
      });
      const modal = page.getByRole("dialog", { name: "Photo et rejeu" });
      for (const [width, height] of [[1200, 800], [375, 740], [800, 390]]) {
        await page.setViewportSize({ width, height });
        await page.evaluate(() => window.openStudio());
        assert.ok(await modal.isVisible());
        assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth));
        await page.getByLabel("Pose", { exact: true }).selectOption("victory");
        assert.equal(await page.evaluate(() => window.actions.at(-1).pose), "victory");
        const shot = page.getByLabel("Plan caméra");
        const sun = page.getByLabel("Du lever au coucher");
        assert.ok(await shot.isHidden());
        await button("Rejeu · 12,0 s").click();
        await button("Pause").click();
        assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth));
        assert.ok(await shot.isVisible());
        for (const plan of ["drone", "low", "ridge"]) {
          await shot.selectOption(plan);
          assert.deepEqual(await page.evaluate(() => window.actions.at(-1)), {
            id: "director", shot: plan, timelapse: false,
          });
        }
        await sun.check();
        assert.ok(await button("Lecture").isVisible());
        assert.equal(await modal.locator('[data-id="solar-time"]').textContent(), "6 h 38");
        assert.deepEqual(await page.evaluate(() => window.actions.at(-1)), {
          id: "director", shot: "ridge", timelapse: true,
        });
        await button("Aperçu").click();
        assert.ok(await shot.isHidden());
        assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth));
        await button("Réglages").click();
        assert.equal(await shot.inputValue(), "ridge");
        await sun.uncheck();
        const time = page.getByRole("slider", { name: "Position du rejeu" });
        await time.press("End");
        assert.equal(await time.inputValue(), "12");
        await button("Photo").click();
        assert.ok(await shot.isHidden());
        assert.equal(await page.getByLabel("Pose", { exact: true }).inputValue(), "victory");
        if (width === 1200) {
          // Deliver the frame immediately, but finish encoding after the
          // missing-frame timeout would have expired. Keep the download local.
          const download = await page.evaluate(async () => {
            const canvas = document.querySelector("canvas");
            const encode = canvas.toBlob.bind(canvas);
            const schedule = window.setTimeout;
            const click = HTMLAnchorElement.prototype.click;
            let file = "";
            try {
              HTMLAnchorElement.prototype.click = function () { file = this.download; };
              window.setTimeout = (fn, delay) => schedule(fn, delay === 6000 ? 0 : delay);
              const done = new Promise(resolve => {
                canvas.toBlob = cb => encode(blob => schedule(() => { cb(blob); resolve(); }, 30));
              });
              document.querySelector('#av-studio [data-id="png"]').click();
              canvas.dispatchEvent(new Event("herisson-photo"));
              await done;
              return file;
            } finally {
              window.setTimeout = schedule;
              HTMLAnchorElement.prototype.click = click;
              delete canvas.toBlob;
            }
          });
          assert.match(download, /^herisson-\d+\.png$/);
        }
        if (width === 1200) await page.keyboard.press("Escape");
        else if (width === 375) await button("Fermer").click();
        else await page.keyboard.press("p");
        await modal.waitFor({ state: "hidden" });
        await page.waitForFunction(() => window.actions.at(-1).id === "close");
      }
      await page.setViewportSize({ width: 1280, height: 720 });
    });

    await t.test("cinematic controls keep immersion optional and distance adaptive", async () => {
      const html = await readFile(new URL("index.html", viewer), "utf8");
      await page.evaluate(source => {
        const doc = new DOMParser().parseFromString(source, "text/html");
        document.body.dataset.habillage = "photo";
        document.body.replaceChildren(doc.getElementById("graphics-quality"));
      }, html);
      await page.addStyleTag({ path: fileURLToPath(new URL("relief.css", viewer)) });
      const distance = page.locator("#cinema-range");
      const immersion = page.getByLabel("Vue immersive");
      assert.ok(await page.getByRole("radio", { name: "Standard" }).isChecked());
      assert.ok(await distance.isHidden());
      assert.ok(await immersion.isHidden());
      await page.getByRole("radio", { name: "Cinématique" }).check();
      assert.ok(await distance.isVisible());
      assert.ok(await immersion.isVisible());
      assert.ok(!(await immersion.isChecked()));
      await immersion.check();
      assert.ok(await page.locator("#cinema-auto").isChecked());
      assert.ok(await distance.isDisabled());
      assert.deepEqual(await distance.evaluate(el => [el.type, el.min, el.max, el.step]), ["range", "50", "500", "25"]);
      await page.getByRole("radio", { name: "Ultra" }).check();
      assert.ok(await distance.isHidden());
      assert.ok(await immersion.isHidden());
      await page.getByRole("radio", { name: "Cinématique" }).check();
      assert.ok(await immersion.isChecked());
    });

    await t.test("immersive view hides map markers and keeps controls accessible", async () => {
      const html = await readFile(new URL("index.html", viewer), "utf8");
      const markers = ["labels", "refuge-markers", "water-markers", "track-markers", "discover-markers"];
      await page.evaluate(({ html, markers }) => {
        const doc = new DOMParser().parseFromString(html, "text/html");
        const viewport = doc.getElementById("viewport");
        for (const id of markers) doc.getElementById(id).textContent = id;
        const controls = ["reglages-toggle", "trails-toggle"];
        document.body.replaceChildren(viewport, ...[...markers, ...controls].map(id => doc.getElementById(id)));
      }, { html, markers });
      await page.addStyleTag({ path: fileURLToPath(new URL("relief.css", viewer)) });
      for (const active of [true, false]) {
        await page.locator("#viewport").evaluate((el, active) => el.toggleAttribute("data-immersive", active), active);
        for (const id of markers) assert.equal(await page.locator("#" + id).isHidden(), active);
        assert.ok(await button("Réglages").isVisible());
        assert.equal(await button("Sentiers").getAttribute("aria-pressed"), "true");
      }
    });
  });
}
