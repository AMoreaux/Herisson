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

    await t.test("cinematic distance starts adaptive and appears only in cinematic mode", async () => {
      const html = await readFile(new URL("index.html", viewer), "utf8");
      await page.evaluate(source => {
        const doc = new DOMParser().parseFromString(source, "text/html");
        document.body.dataset.habillage = "photo";
        document.body.replaceChildren(doc.getElementById("graphics-quality"));
      }, html);
      await page.addStyleTag({ path: fileURLToPath(new URL("relief.css", viewer)) });
      const distance = page.locator("#cinema-range");
      assert.ok(await page.getByRole("radio", { name: "Standard" }).isChecked());
      assert.ok(await distance.isHidden());
      await page.getByRole("radio", { name: "Cinématique" }).check();
      assert.ok(await distance.isVisible());
      assert.ok(await page.locator("#cinema-auto").isChecked());
      assert.ok(await distance.isDisabled());
      assert.deepEqual(await distance.evaluate(el => [el.type, el.min, el.max, el.step]), ["range", "50", "500", "25"]);
      await page.getByRole("radio", { name: "Ultra" }).check();
      assert.ok(await distance.isHidden());
    });
  });
}
