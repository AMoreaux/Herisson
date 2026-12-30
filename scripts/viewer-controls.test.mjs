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
    const localModules = route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<div id="home"></div>' });
      if (/^\/supabase\/functions\/_shared\/coros\/[\w-]+\.js$/.test(url.pathname)) {
        return route.fulfill({ path: fileURLToPath(new URL(".." + url.pathname, import.meta.url)) });
      }
      if (!/^\/(?:(?:(?:climbing|sports)\/)?[\w-]+\.js|donnees\/[\w.-]+\.json|assets\/(?:app\/)?[\w-]+\.(?:png|svg))$/.test(url.pathname)) return route.abort();
      return route.fulfill({ path: fileURLToPath(new URL(url.pathname.slice(1), viewer)) });
    };
    await page.route("**/*", localModules);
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
        const state = {
          active: true, duration: 12, rawDuration: 12, cursor: null, playing: false,
          free: true, details: true, lens: "standard", clips: 2, group: true, partners: 1,
        };
        window.actions = [];
        const studio = mountStudio((op, options) => {
          if (op !== "cinema") throw new Error("Unexpected gameplay command");
          if (options.id !== "status") window.actions.push(options);
          if (options.id === "photo") Object.assign(state, { cursor: null, playing: false, montage: false });
          if (options.id === "lens") state.lens = options.lens;
          if (options.id === "replay") Object.assign(state, { cursor: 0, playing: true, duration: 12, montage: false });
          if (options.id === "highlights") Object.assign(state, { cursor: 0, playing: true, duration: 6, montage: true });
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
        const lens = page.getByLabel("Caméra", { exact: true });
        for (const id of ["chest", "eyes", "tripod", "aerial"]) {
          await lens.selectOption(id);
          assert.equal(await page.evaluate(() => window.actions.at(-1).lens), id);
          assert.ok(await button("Garder en marche").isVisible());
          assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth));
        }
        await lens.selectOption("standard");
        assert.match(await modal.getByRole("status").innerText(), /continue en direct/);
        await button("Moments forts").click();
        assert.equal(await button("Moments forts").getAttribute("aria-pressed"), "true");
        assert.equal(await modal.getByRole("slider").getAttribute("max"), "6");
        await lens.selectOption("chest");
        assert.ok(await shot.isDisabled());
        await lens.selectOption("standard");
        assert.ok(await shot.isEnabled());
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
      await page.evaluate(() => window.openStudio());
      await page.getByLabel("Caméra", { exact: true }).selectOption("chest");
      await button("Garder en marche").click();
      await modal.waitFor({ state: "hidden" });
      await page.waitForFunction(() => window.actions.at(-1).id === "close");
      assert.deepEqual(await page.evaluate(() => window.actions.slice(-2).map(action => action.id)), ["keep", "close"]);
      await page.setViewportSize({ width: 1280, height: 720 });
    });

    await t.test("Adventure HUD keeps the pack, replay and reachable inventory accessible without idle gestures", async t => {
      const html = await readFile(new URL("index.html", viewer), "utf8");
      for (const mobile of [false, true]) {
        const page = await browser.newPage({ hasTouch: mobile });
        t.after(() => page.close());
        await page.route("**/*", localModules);
        page.setDefaultTimeout(5000);
        const button = name => page.getByRole("button", { name, exact: true });
        const press = target => mobile ? target.tap() : target.click();
        await page.goto(origin);
        await page.setViewportSize(mobile ? { width: 320, height: 568 } : { width: 1280, height: 800 });
        for (const name of ["ground", "adventure", "hud", "mobile"])
          await page.addStyleTag({ path: fileURLToPath(new URL(name + ".css", viewer)) });
        await page.evaluate(async ({ html, mobile }) => {
          const doc = new DOMParser().parseFromString(html, "text/html");
          document.body.replaceChildren(...doc.body.children);
          Object.assign(document.body.dataset, { adventure: "", adventureOnly: "", mode: "trail" });
          document.body.toggleAttribute("data-mobile", mobile);
          window.actions = [];
          window.live = {
            discovery: true, adventure: true, free: true, studioReady: true,
            camera: "drone", intensity: 65, velocity: 0, journal: { heading: 0, drops: 300 },
            scene: Date.parse("2026-07-15T15:13:00Z") / 1000, season: "Été", daylightS: 2420,
            metrics: {}, thresholds: [35, 55, 75, 90, 100], zoneNames: ["Repos"], fatigue: {}, quick: {}, actual: 0,
            weather: { temp: 4, wind: 7, label: "Clair" },
          };
          window.pyren3dCourse = raw => {
            const action = JSON.parse(raw);
            if (action.action === "hud-now") return JSON.stringify(window.live);
            window.actions.push(action);
            if (action.op === "hand-plan") return JSON.stringify({ moves:[{id:"flask", slot:"bag", seconds:3}] });
            if (action.op === "info") return JSON.stringify({
              filteredSource: !!window.live.quick.fill?.raw,
              habits: ["watch", "laces"], journey: { drops: 300 }, status: {},
              pack: window.pack ?? { items: [{ id: "snack", name: "Barre", kind: "food", qty: 2, slot: "bag", retrieveS: 12 }] },
            });
            if (action.op === "cinema") return JSON.stringify({
              active: true, cursor: null, duration: 12, free: true, details: action.enabled ?? true,
            });
            return "{}";
          };
          await import("./hud.js");
          document.body.dataset.trailLive = "";
        }, { html, mobile });
        const photo = button("Photo et rejeu");
        await photo.waitFor();
        assert.equal(await page.locator("#rh-daylight").innerText(), "Coucher à 21:15");
        const clock = await page.locator(".rh-clock").boundingBox();
        const weather = await page.locator(".rh-weather").boundingBox();
        assert.ok(clock.x + clock.width <= weather.x, "the sunset time leaves room for the weather controls");
        await page.evaluate(() => {
          window.live.scene = Date.parse("2026-07-15T20:00:00Z") / 1000;
          window.live.daylightS = 0;
          window.live.sunrise = Date.parse("2026-07-16T04:36:00Z") / 1000;
          document.body.dataset.trailLive = "night";
        });
        await page.locator("#rh-daylight", { hasText: "Lever à 06:36" }).waitFor();

        const send = data => page.evaluate(detail => {
          window.dispatchEvent(new CustomEvent("adventure-feed", { detail }));
        }, JSON.stringify(data));
        const result = page.locator("#av-expedition-result");
        await send({ kind: "visit", name: "Refuge", amount: 0 });
        assert.ok(await result.isHidden());
        await send({ kind: "expedition", category: "site", name: "Hospice de France", reward: 0, premium: 0 });
        assert.ok(await result.isVisible());
        assert.match(await result.innerText(), /Hospice de France/);
        assert.equal(await result.locator("dd").last().innerText(), "0 gouttes");
        assert.ok(await result.evaluate(el => el.scrollWidth <= el.clientWidth));
        await press(button("Continuer l’aventure"));
        assert.ok(await result.isHidden());
        await send({ kind: "expedition", category: "animal", name: "Isard", reward: 50 });
        assert.equal(await result.locator("dd").last().innerText(), "+50 gouttes");
        await page.keyboard.press("Escape");
        await result.waitFor({ state: "hidden" });

        assert.equal(await button("Gestes à l’arrêt").count(), 0);
        await page.keyboard.press("b");
        const pack = page.locator("#av-dialog");
        await pack.getByText("Enchaîner des actions du sac").waitFor();
        assert.equal(await pack.getByText("Gestes à l’arrêt").count(), 0);
        await press(pack.getByRole("button", { name: "Fermer" }));
        await press(photo);
        if (mobile) await page.setViewportSize({ width: 720, height: 360 });
        await press(page.getByLabel("Plans rapprochés"));
        assert.ok(await page.evaluate(() => window.actions.some(a => a.op === "cinema" && a.id === "details" && a.enabled === false)));
        await press(button("Rejeu · 12,0 s"));
        await press(page.locator('#av-studio [data-id="close"]'));
        await page.waitForFunction(() => window.actions.some(a => a.id === "close"));
        assert.ok(await page.evaluate(() => window.actions.some(a => a.id === "replay")));
        await page.evaluate(() => {
          window.live.camera = "eyes";
          window.live.studioReady = false;
          document.body.dataset.trailLive = "eyes";
        });
        await photo.waitFor({ state: "hidden" });
        await page.evaluate(() => {
          document.documentElement.dataset.renderMode = "2d";
          window.live.journal.packAccess = true;
          document.body.dataset.trailLive = "2d";
        });
        await page.locator("#rh-studio[hidden]").waitFor({ state: "attached" });
        assert.ok(await photo.isHidden());
        assert.ok(await page.locator("#rh-access").isHidden());

        // A hover label used to shift the last item away from a tap after scrolling.
        if (mobile) await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate(() => {
          window.live.journal.packAccess = false;
          const items = Array.from({ length: 10 }, (_, n) => ({
            id: "snack-" + n, name: "Purée énergétique aux fruits " + n, kind: "food",
            slot: "bag", qty: 1, quick: true, slots: ["bag", "hand"],
          }));
          window.live.quick.equipment = { items, hands: [null, null] };
          document.body.dataset.trailLive = "pockets";
        });
        if (mobile) await press(button("Actions et équipement"));
        const strip = page.locator("#rh-slots");
        const last = strip.locator("button").nth(9);
        await last.waitFor();
        assert.equal(await last.getAttribute("aria-keyshortcuts"), null);
        assert.equal(await strip.evaluate(el => el.scrollWidth > el.clientWidth), mobile);
        await press(last);
        await page.waitForFunction(() => window.actions.some(a => a.op === "eat" && a.id === "snack-9"));

        // Take another portion from the belt without swapping or eating the held one.
        await page.evaluate(() => {
          window.actions.length = 0;
          const gear = window.live.quick.equipment;
          const snack = gear.items.at(-1);
          gear.hands[0] = snack.id;
          Object.assign(snack, { qty: 3, slot: "hand", side: "left", portions: [
            { slot: "hand", qty: 1, moves: [{ slot: "bag" }] },
            { slot: "bag", quick: true, qty: 2, moves: [{ slot: "hand" }] },
          ] });
          window.pack = { items: [snack], storage: [{ zones: [{ slot: "bag", label: "Ceinture", quick: true }] }] };
          document.body.dataset.trailLive = "held";
        });
        const left = page.locator('#rh-hands [data-cell="left"][data-active]');
        const right = page.locator('#rh-hands [data-cell="right"]');
        await left.waitFor();
        const session = mobile && engine === chromium ? await page.context().newCDPSession(page) : null;
        const touch = (type, ...touchPoints) => session.send("Input.dispatchTouchEvent", { type, touchPoints });
        const center = async locator => {
          const box = await locator.boundingBox();
          return { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
        };
        const start = await center(last);
        // A cancelled press can still receive a click on the captured button.
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.evaluate(() => window.dispatchEvent(new Event("blur")));
        await page.mouse.up();
        async function drag(source, target, cancel = false) {
          const start = await center(source), dest = await center(target);
          if (session) {
            await touch("touchStart", start);
            await touch("touchMove", { id: 1, x: (start.x + dest.x) / 2, y: (start.y + dest.y) / 2 });
            await touch("touchMove", dest);
          } else {
            await page.mouse.move(start.x, start.y);
            await page.mouse.down();
            await page.mouse.move(dest.x, dest.y, { steps: 4 });
          }
          assert.equal(await target.getAttribute("data-drop"), target === left ? "denied" : "over");
          if (session) await touch(cancel ? "touchCancel" : "touchEnd");
          else {
            if (cancel) await page.keyboard.press("Escape");
            await page.mouse.up();
          }
          assert.equal(await page.locator(".av-drag-tag, #rh-hands [data-drop], #rh-slots[data-drop], [data-lifted]").count(), 0);
        }
        await drag(last, left);
        await drag(last, right, true);
        await drag(last, right);
        await drag(left, strip, true);
        await drag(left, strip);
        assert.deepEqual(await center(last), start);
        // The last reachable item leaves a target even when the bar is empty.
        await page.evaluate(() => {
          const flask = { id:"flask", kind:"bottle", name:"Flasque", waterMl:300, qty:1,
            slot:"hand", side:"left", slots:["bag", "hand"], moves:[{slot:"bag"}] };
          window.live.quick.equipment = { items:[flask], hands:[flask.id, null] };
          window.pack.items = [flask];
          document.body.dataset.trailLive = "flask";
        });
        await strip.locator("button").first().waitFor({ state: "detached" });
        await drag(left, strip);
        assert.deepEqual(await page.evaluate(() => window.actions.filter(a => ["eat", "drink", "move"].includes(a.op))), [
          { action: "adventure", op: "move", id: "snack-9", fromSlot: "bag", slot: "hand", side: "right" },
          { action: "adventure", op: "move", id: "snack-9", fromSlot: "hand", slot: "bag", side: "left" },
          { action: "adventure", op: "move", id: "flask", slot: "bag" },
        ]);

        // Refilling can affect a partially used flask even if it is tucked in the pack.
        await page.evaluate(() => {
          window.pack.items[0].capacityMl = 500;
          window.live.quick.fill = { raw:true, allowed:true };
          document.body.dataset.trailLive = "source";
        });
        const fill = page.locator("#rh-quick-fill");
        const confirm = page.getByRole("dialog", { name: "Remplir sans traiter ?" });
        const fills = () => page.evaluate(() => window.actions.filter(a => a.op === "fill").length);
        await press(fill);
        assert.match(await confirm.innerText(), /300 ml d’eau potable/);
        await press(confirm.getByText("Annuler"));
        assert.equal(await fills(), 0);
        await press(fill);
        await page.evaluate(() => { window.pack.items[0].waterMl = 175; });
        await press(confirm.getByText("Remplir quand même"));
        await page.locator("#rh-limit", { hasText:"le contenu du sac a changé" }).waitFor();
        assert.equal(await fills(), 0);
        await press(fill);
        assert.match(await confirm.innerText(), /175 ml d’eau potable/);
        await press(confirm.getByText("Remplir quand même"));
        await page.waitForFunction(() => window.actions.some(a => a.op === "fill"));
        assert.equal(await fills(), 1);
        await page.evaluate(() => {
          window.pack.items[0].waterMl = 0;
          document.body.dataset.trailLive = "empty";
        });
        await press(fill);
        assert.equal(await fills(), 2);

        // When the hands are busy, the same warning belongs in the stow prompt.
        await page.evaluate(() => {
          const gear = window.live.quick.equipment;
          gear.handErrors = { fill:"Libère une main." };
          window.pack.items[0].waterMl = 300;
          document.body.dataset.trailLive = "blocked";
        });
        await page.locator("#rh-quick-fill[data-hand-lock]").waitFor();
        await press(fill);
        const plan = page.locator("#rh-tools-choice");
        assert.match(await plan.innerText(), /300 ml d’eau potable/);
        assert.ok(await plan.getByText("Annuler").evaluate(el => el === document.activeElement));
        await press(plan.getByText("Annuler"));
        assert.equal(await fills(), 2);
      }
    });

    await t.test("battery saver persists and controls the main canvas", async () => {
      const html = await readFile(new URL("index.html", viewer), "utf8");
      const choice = page.locator("[data-battery-choice]");
      for (const enabled of [false, true]) {
        await page.goto(origin);
        await page.evaluate(async source => {
          const doc = new DOMParser().parseFromString(source, "text/html");
          document.body.replaceChildren(doc.getElementById("graphics-quality"), doc.getElementById("viewport"));
          const { bindBatterySaver } = await import("./mobile.js");
          bindBatterySaver(document);
        }, html);
        assert.equal(await choice.isChecked(), enabled);
        await choice.setChecked(!enabled);
        assert.equal(await page.locator("#viewport[data-battery-saver]").count(), Number(!enabled));
      }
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
