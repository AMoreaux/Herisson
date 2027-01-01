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
      if (!/^\/(?:(?:(?:climbing|sports|locales)\/)?[\w-]+\.js|donnees\/[\w.-]+\.json|assets\/(?:app\/)?[\w-]+\.(?:png|svg))$/.test(url.pathname)) return route.abort();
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

    await t.test("runner language switches in place and survives a reload", async () => {
      await page.goto(origin);
      const mount = () => page.evaluate(async () => {
        const { startLanguage, mountLanguageChoice } = await import("./language.js");
        const { navigation } = await import("./home.js");
        const { identityMarkup } = await import("./athlete.js");
        const home = document.getElementById("home");
        home.innerHTML = navigation("athlete") + '<div id="profil-dialog" lang="fr"><div id="runner-identity"></div></div>';
        const identity = home.querySelector("#runner-identity");
        identity.innerHTML = identityMarkup();
        await startLanguage();
        mountLanguageChoice(identity);
      });
      await mount();
      const choice = page.locator("#runner-language");
      const name = page.locator("#runner-name");
      assert.equal(await choice.inputValue(), "fr");
      await name.fill("Accueil");
      await choice.selectOption("es");
      await page.getByLabel("Idioma del juego").waitFor();
      assert.equal(await page.locator("html").getAttribute("lang"), "es");
      assert.equal(await page.locator("nav").getAttribute("aria-label"), "Navegación principal");
      assert.equal(await name.inputValue(), "Accueil");
      await page.evaluate(() => {
        document.querySelector("#home").insertAdjacentHTML("beforeend",
          '<p id="live">Météo</p><bdi translate="no">Accueil</bdi><select id="stable"><option>Accueil</option></select>');
      });
      assert.equal(await page.locator("#live").textContent(), "Tiempo");
      assert.equal(await page.evaluate(async () => {
        const { setText } = await import("./live-panel.js");
        const live = document.querySelector("#live");
        const before = live.firstChild;
        setText(live, "Météo");
        return before === live.firstChild;
      }), true);
      assert.equal(await page.locator("bdi").textContent(), "Accueil");
      assert.equal(await page.locator("#stable").inputValue(), "Accueil");
      await page.evaluate(() => { document.querySelector("#live").firstChild.data = "Rosa prend la tête"; });
      assert.equal(await page.locator("#live").textContent(), "Rosa se pone en cabeza");
      await choice.selectOption("en");
      await page.getByLabel("Game language").waitFor();
      assert.equal(await page.locator("#live").textContent(), "Rosa takes the lead");
      assert.equal(await name.inputValue(), "Accueil");
      assert.equal(await name.getAttribute("placeholder"), "Choose my nickname");
      await page.reload();
      await mount();
      assert.equal(await choice.inputValue(), "en");
      assert.equal(await page.locator("nav").getAttribute("aria-label"), "Main navigation");
      await page.evaluate(() => {
        document.getElementById("profil-dialog").innerHTML = '<header class="pf-head"><div>Fiche athlète</div></header>';
      });
      await page.getByLabel("Game language").waitFor();
      await choice.selectOption("fr");
      await page.getByLabel("Langue du jeu").waitFor();
      assert.equal(await page.locator("nav").getAttribute("aria-label"), "Navigation principale");
      assert.equal(await page.locator("html").getAttribute("lang"), "fr");
      await page.evaluate(async () => {
        const { followLanguage } = await import("./language.js");
        const frame = document.createElement("iframe");
        document.body.append(frame);
        frame.contentDocument.title = "Hérisson · Course";
        frame.contentDocument.body.textContent = "Reprendre";
        followLanguage(frame.contentWindow);
        Object.defineProperty(window, "localStorage", {
          configurable: true, get() { throw new Error("blocked"); },
        });
      });
      await choice.selectOption("es");
      assert.equal(await page.locator(".runner-language [role=status]").textContent(),
        "Esta opción no se guardará en este dispositivo.");
      assert.equal(await page.frameLocator("iframe").locator("body").textContent(), "Reanudar");
      assert.equal(await page.frameLocator("iframe").locator("title").textContent(), "Hérisson · Carrera");
      await choice.selectOption("fr");
      assert.equal(await page.frameLocator("iframe").locator("body").textContent(), "Reprendre");
      await page.goto(origin);
    });

    await t.test("activity imports pair each accessible name with the right provider and local logo", async () => {
      await page.setContent(sportButtons());
      for (const [name, provider, logo] of providers) {
        const action = button(name);
        assert.equal(await action.getAttribute("data-provider"), provider);
        assert.equal(await action.locator("img").getAttribute("src"), logo);
      }
    });

    await t.test("a race decision leaves the live standings in place until the runner returns to Course", async () => {
      for (const mobile of [false, true]) {
        await page.goto(origin);
        await page.setViewportSize({ width: mobile ? 375 : 1200, height: 480 });
        for (const name of ["home", "competition", "race-live", "race-journal", "mobile"])
          await page.addStyleTag({ path: fileURLToPath(new URL(name + ".css", viewer)) });
        await page.evaluate(async mobile => {
          const { createLive } = await import("./race-live.js");
          document.body.toggleAttribute("data-mobile", mobile);
          const home = document.querySelector("#home");
          home.className = "hm-race";
          home.innerHTML = '<main class="aneto"><div class="hm-relief"></div><div data-network hidden></div></main>';
          const rows = Array.from({ length: 10 }, (_, i) => ({
            bib: i + 1, rank: i + 1, name: "Dossard " + (i + 1), me: i === 0, m: 900 - 10 * i, status: "running",
          }));
          const state = { ...rows[0], pace: 60, speed: 9, time: 360, weather: { temp: 12, wind: 5 } };
          const race = { phase: "live", rows, me: { plan: { kit: [] }, state } };
          const live = createLive({
            root: home.querySelector("main"), clock: String, mobile, signal: new AbortController().signal,
            route: { name: "Aneto", m: 10702, aid: 3500, summit: 6000 }, scene: { action() {} },
          }, race);
          live.update(race);
          window.promptDecision = () => {
            state.raceEvents = [{ id: 1, start: { m: 900, at: 360 }, digestion: {} }];
            rows[7].m += 15;
            rows[7].rank = 7;
            rows[6].rank = 8;
            [rows[6], rows[7]] = [rows[7], rows[6]];
            live.update(race);
          };
          window.withdrawRunner = () => {
            const [runner] = rows.splice(6, 1);
            rows.push({ ...runner, status: "out", withdrawn: true, rank: null });
            live.update(race);
          };
        }, mobile);
        const nav = page.locator(mobile ? ".tv-mobile" : ".tv-tabs");
        await nav.locator("[data-pane=rank]").press("Enter");
        const dossard = page.locator('[data-standings] [data-follow="8"]');
        const cheer = page.locator('[data-cheer="8"]');
        const original = await cheer.elementHandle();
        await cheer.focus();
        const rail = page.locator(".tv-rail");
        const top = await rail.evaluate(node => node.scrollTop);
        assert.ok(top > 0);
        await page.evaluate(() => window.promptDecision());
        assert.equal(await rail.evaluate(node => node.scrollTop), top);
        assert.ok(await original.evaluate(node => node.isConnected && document.activeElement === node));
        await original.dispose();
        assert.equal(await dossard.evaluate(node => node.previousElementSibling.innerText), "7e");
        await page.evaluate(() => window.withdrawRunner());
        assert.equal(await rail.evaluate(node => node.scrollTop), top);
        assert.ok(await dossard.evaluate(node => document.activeElement === node));
        await nav.locator("[data-pane=run]").press("Enter");
        assert.ok(await page.locator("[data-decision]").isVisible());
        if (mobile) assert.equal(await rail.evaluate(node => node.scrollTop), 0);
      }
      await page.setViewportSize({ width: 1280, height: 720 });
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
            walkName: "Refugio Cap de Llauset", walkRemaining: 26200, walkProfile: [998, 12240, 1355],
            effort: .48, hr: 117,
            camera: "drone", intensity: 65, velocity: 0, journal: { heading: 0, drops: 300 },
            scene: Date.parse("2026-07-15T15:13:00Z") / 1000, season: "Été", daylightS: 4468,
            metrics: {}, thresholds: [35, 55, 75, 90, 100], zoneNames: ["Repos"], fatigue: {}, quick: {}, actual: 0,
            weather: { temp: 4, wind: 7, label: "Clair" },
          };
          window.pyren3dCourse = raw => {
            const action = JSON.parse(raw);
            if (action.action === "hud-now") return JSON.stringify(window.live);
            if (action.action === "hud-effort") {
              const fatigue = { cardio: 0, legs: 0, arms: 0, gut: 0, thermal: 0, mental: 0 };
              return JSON.stringify({
                effort: window.live.effort, hr: window.live.hr, rest: 50, max: 190, speed: 4.3,
                energy: .9, pending: 0, fatigue,
                load: { moving: true, base: .55, terrain: .021, costs: fatigue },
              });
            }
            if (action.name === "sit" || action.name === "stand") {
              window.live.seated = action.name === "sit";
              return JSON.stringify({ seated: window.live.seated });
            }
            window.actions.push(action);
            if (action.op === "hand-plan") {
              const poles = window.live.quick.equipment.hands.includes("pair");
              return JSON.stringify({ moves: [poles ? {id:"pair", slot:"strap", seconds:5} : {id:"flask", slot:"bag", seconds:3}] });
            }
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
        const credits = page.locator("#credits-box");
        await credits.evaluate(dialog => dialog.showModal());
        await page.keyboard.press("k");
        await page.keyboard.press("j");
        const efforts = () => page.evaluate(() => window.actions.filter(a => a.action === "hud-intensity").map(a => a.intensity));
        assert.deepEqual(await efforts(), []);
        await page.keyboard.press("Escape");
        await credits.waitFor({ state: "hidden" });
        await page.keyboard.press("k");
        assert.deepEqual(await efforts(), [66]);
        await page.keyboard.press("j");
        assert.equal(await page.locator(".rh-fold, #rh-summary, #rh-grip").count(), 0);
        if (mobile) {
          assert.doesNotMatch(await page.locator("#race-hud").innerText(), /\bnull\b/);
          const tabs = page.locator("#rh-dots button");
          assert.equal(await tabs.count(), 4);
          assert.ok(await tabs.evaluateAll(items => items.every(item => {
            const box = item.getBoundingClientRect();
            return box.left >= 0 && box.right <= innerWidth && box.height >= 44 && box.width >= 44;
          })));
          await press(button("Vue terrain"));
          await press(button("Vue terrain"));
          await page.locator("#rh-outlook").waitFor();
          await press(button("État et effort"));
          await page.locator("#rh-readings").waitFor();
        }
        await press(button("Comprendre mon effort réel"));
        // A visibility check alone misses a navigation sheet intercepting taps.
        await press(page.locator("#rh-factors", { hasText: "Technicité du terrain" }));
        await press(page.locator("#rh-strain-list .rh-strain").last());
        await press(button("Fermer le détail de l’effort"));
        assert.ok(await page.locator("#rh-explain").isHidden());
        assert.ok(await button("Arrêter le trajet").isVisible());
        assert.equal(await page.locator("#rh-daylight").innerText(), "Coucher à 21:15");
        const clock = await page.locator(".rh-clock").boundingBox();
        const weather = await page.locator(".rh-weather").boundingBox();
        assert.ok(clock.x + clock.width <= weather.x, "the sunset time leaves room for the weather controls");
        await page.evaluate(() => {
          delete window.live.walkRemaining;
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

        // A pair takes both hands. The same shortcut should stow it without a side picker.
        const showPoles = held => page.evaluate(held => {
          const pair = { id: "pair", kind: "poles", name: "Kiprun Trail carbone", qty: 1,
            slot: held ? "hand" : "strap", quick: !held, slots: ["strap", "hand"],
            moves: [{ slot: held ? "strap" : "hand" }] };
          window.pack = { items: [pair] };
          window.live.quick = { equipment: { items: [pair], hands: held ? [pair.id, pair.id] : [null, null] } };
          document.body.dataset.trailLive = pair.slot;
        }, held);
        const poles = strip.locator('button:has([data-tool="pair"])');
        const moves = () => page.evaluate(() => window.actions.filter(a => a.op === "move" && a.id === "pair"));
        const take = { action: "adventure", op: "move", id: "pair", slot: "hand" };
        await showPoles(false);
        const key = await poles.getAttribute("aria-keyshortcuts");
        assert.ok(key);
        if (!mobile) {
          await poles.click({ button: "right" });
          assert.match(await plan.innerText(), /Sortir les bâtons/);
          assert.doesNotMatch(await plan.innerText(), /Main gauche|Main droite/);
          await press(plan.getByRole("button", { name: "Fermer" }));
        }
        await press(poles);
        assert.ok(await plan.isHidden());
        assert.deepEqual(await moves(), [take]);
        await showPoles(true);
        await poles.locator("span", { hasText: "Ranger" }).waitFor();
        assert.equal(await poles.getAttribute("aria-keyshortcuts"), key);
        if (mobile) await press(poles);
        else await page.keyboard.press(key);
        assert.ok(await plan.isHidden());
        assert.deepEqual(await moves(), [take, { ...take, slot: "strap" }]);

        // A long press still gives the battery reading when both hands are busy.
        await page.evaluate(() => {
          const pair = window.pack.items[0];
          const lamp = { id:"lamp", kind:"lamp", name:"Frontale", slots:["worn","bag"], slot:"worn", qty:1,
            chargePct:76, remainingS:3600, handError:"Libère une main." };
          const spikes = { id:"spikes", kind:"crampons", name:"Crampons acier", slots:["worn","bag"], slot:"bag", qty:1,
            handError:"Libère tes deux mains." };
          const snack = { id:"bar", kind:"food", name:"Barre", slots:["jacket","hand"], slot:"jacket", qty:1,
            quick:true, moves:[{slot:"hand", error:"Mains occupées."}] };
          window.pack = { items:[pair, lamp, spikes, snack] };
          window.live.quick.equipment = { items:window.pack.items, hands:[pair.id, pair.id], light:2 };
          document.body.dataset.trailLive = "tools";
        });
        const lamp = page.locator('#rh-hands [data-cell="lamp"]');
        const spikes = page.locator('#rh-hands [data-cell="crampons"]');
        // A short tap or keyboard shortcut still offers to stow the poles first.
        await lamp.waitFor();
        for (const [tool, verb] of [[lamp, "éteindre"], [spikes, "chausser les crampons"]]) {
          if (mobile) await press(tool);
          else await page.keyboard.press(await tool.getAttribute("aria-keyshortcuts"));
          assert.equal(await plan.locator(".rh-confirm").innerText(), "Ranger les bâtons et " + verb);
          await press(plan.getByText("Annuler"));
        }
        assert.deepEqual(await moves(), [take, { ...take, slot: "strap" }]);
        const closeTools = () => press(plan.getByRole("button", { name:"Fermer" }));
        const inspectTool = async target => {
          await target.waitFor();
          if (session) {
            await touch("touchStart", await center(target));
            await plan.waitFor();
            await touch("touchEnd");
          } else await target.click({ button:"right" });
        };
        await inspectTool(lamp);
        assert.match(await plan.innerText(), /76 % · 60 min/);
        assert.equal(await plan.locator("button:disabled").count(), 5);
        const standard = plan.getByRole("group", { name:"Standard" });
        if (mobile) await press(standard);
        else await standard.focus();
        assert.match(await plan.locator('[role="tooltip"]:visible').innerText(), /Range tes bâtons/);
        await closeTools();
        await inspectTool(spikes);
        assert.match(await plan.innerText(), /Crampons acier/);
        assert.ok(await plan.getByRole("button", { name:"Chausser" }).isDisabled());
        await closeTools();
        await inspectTool(strip.locator('button:has([data-tool="bar"])'));
        for (const name of ["Main gauche", "Main droite"])
          assert.ok(await plan.getByRole("button", { name }).isDisabled());
        await closeTools();
        assert.deepEqual(await moves(), [take, { ...take, slot: "strap" }]);
        await inspectTool(lamp);
        await page.evaluate(() => {
          const gear = window.live.quick.equipment;
          const [pair, lamp, spikes, snack] = gear.items;
          pair.slot = "strap";
          snack.slot = "hand";
          gear.hands = [snack.id, null];
          gear.light = lamp.chargePct = lamp.remainingS = 0;
          delete lamp.handError;
          document.body.dataset.trailLive = "empty-lamp";
        });
        await lamp.locator("small", { hasText:"0%" }).waitFor({ state:"attached" });
        assert.match(await plan.innerText(), /0 % · 0 min/);
        assert.ok(await plan.getByRole("button", { name:"Ranger" }).isEnabled());
        assert.match(await standard.getAttribute("aria-description"), /batterie/);
        await closeTools();
        await press(lamp);
        assert.ok(await plan.isHidden());
        assert.deepEqual(await moves(), [take, { ...take, slot: "strap" }]);
        await right.click({ button:"right" });
        assert.ok(await plan.getByRole("button", { name:/Kiprun.*2 mains/ }).isDisabled());
        await closeTools();

        await page.evaluate(() => {
          Object.assign(window.live, { adventure: false, canSit: true, camp: {}, camera: "chase" });
          delete document.body.dataset.adventure;
          delete document.body.dataset.adventureOnly;
          document.body.dataset.trailLive = "discovery";
        });
        await page.locator('#race-hud[data-view="discovery"]').waitFor({ state: "attached" });
        assert.equal(await page.locator("#rh-explore").count(), 0);
        const measures = page.locator("#rh-stats");
        const bounds = await measures.boundingBox();
        await press(measures);
        await page.locator("#rh-stats-info").waitFor();
        assert.deepEqual(await measures.boundingBox(), bounds);
        await press(button("Fermer les mesures"));
        await press(page.locator("#rh-sit"));
        await press(button("Bivouac"));
        assert.ok(await button("Se relever").isHidden());
        await press(button("Retour au paysage"));
        await press(button("Bivouac"));
        await page.keyboard.press("Escape");
        await press(button("Se relever"));
        await page.locator("#landscape-seat").waitFor({ state: "hidden" });
      }
    });

    await t.test("pre-run gear keeps long choices readable and changes private until saved", async () => {
      await page.goto(origin);
      await page.setViewportSize({ width: 320, height: 568 });
      for (const name of ["pack-editor", "controls"])
        await page.addStyleTag({ path: fileURLToPath(new URL(name + ".css", viewer)) });
      await page.evaluate(async () => {
        document.body.innerHTML = '<section id="course" hidden></section><dialog id="profil-dialog" hidden></dialog>';
        const { packEditor } = await import("./pack-editor.js");
        const crampons = { nom: "Petzl Irvis Leverlock Fil", masse_kg: 0.74, emporte: true,
          reference: { id: "irvis" }, usages: { pente_raide: true } };
        window.pyren3dCourse = raw => {
          const request = JSON.parse(raw);
          if (request.action === "bag") return JSON.stringify({
            bag: { articles: [], vetements: [], contenants: [] }, gear: {}, catalog: [{ id: "irvis", gear: ["crampons", crampons] }],
          });
          window.saved = request;
          return '{"saved":true}';
        };
        packEditor().edit();
      });
      assert.equal(await page.locator("#rh-kit details").count(), 0);
      assert.ok(await button("Enregistrer").isVisible());
      const choice = page.getByRole("combobox", { name: "Crampons", exact: true });
      assert.ok((await choice.boundingBox()).height >= 44);
      await choice.focus();
      await choice.selectOption("irvis");
      assert.ok(await choice.evaluate(el => document.activeElement === el));
      const label = page.locator('.kit-gear:has([data-gear=crampons]) span');
      assert.equal(await label.innerText(), "Petzl Irvis Leverlock Fil · 740\u00a0g · pente raide");
      assert.ok(await label.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight));
      await button("Annuler").click();
      assert.equal(await page.evaluate(() => window.saved), undefined);
      await page.evaluate(() => document.getElementById("rh-kit").edit());
      assert.equal(await choice.inputValue(), "");
      await choice.selectOption("irvis");
      await button("Enregistrer").click();
      assert.equal(await page.evaluate(() => window.saved.gear.crampons.reference.id), "irvis");
      await page.setViewportSize({ width: 1280, height: 720 });
    });

    await t.test("route filters count matches, keep keyboard focus and clear the whole search", async () => {
      await page.goto(origin);
      for (const name of ["course", "controls"])
        await page.addStyleTag({ path: fileURLToPath(new URL(name + ".css", viewer)) });
      await page.evaluate(async () => {
        document.body.innerHTML = '<section id="course" hidden></section><dialog id="profil-dialog" hidden></dialog>';
        window.pyren3dMeteoInfo = window.pyren3dProfilInfo = () => "{}";
        const routes = ["Paderna", "Rencluse"].map((name, index) => ({
          name, dest: name, index, key: name, kind: "boucle", type: "Boucle", grade: "T3",
          m: 10500, up: 700, down: 700, max: 2500, seconds: 10000,
        }));
        window.pyren3dCourse = raw => {
          const { action, filters } = JSON.parse(raw);
          if (action === "open") return JSON.stringify({ catalog: [], gear: {}, bag: { articles: [], vetements: [], contenants: [] } });
          if (action === "routes") return JSON.stringify({ routes, starts: [], places: [], grid: { size: 54000 } });
          if (action === "filter") return JSON.stringify({ indices: filters.grade === "T1" ? [] : [0, 1] });
          return "{}";
        };
        await import("./course.js");
        location.hash = "#course";
      });
      const filters = page.locator('[data-do="filters"]');
      const modal = page.getByRole("dialog", { name: "Filtres et tri" });
      const reset = button("Réinitialiser les filtres");
      const search = page.getByLabel("Rechercher une destination");
      await search.fill("Paderna");
      await filters.press("Enter");
      assert.equal(await modal.getByRole("status").innerText(), "1 parcours");
      await reset.click();
      assert.ok(await reset.isHidden());
      const grade = modal.getByLabel("Difficulté max.");
      await grade.selectOption("T1");
      assert.equal(await modal.getByRole("status").innerText(), "0 parcours");
      await page.keyboard.press("Escape");
      await modal.waitFor({ state: "hidden" });
      assert.ok(await filters.evaluate(el => document.activeElement === el));
      assert.equal(await search.inputValue(), "");
      assert.equal(await page.locator(".rc-route").count(), 0);
      await filters.click();
      assert.equal(await grade.inputValue(), "T1");
      await reset.press("Enter");
      await button("Voir les parcours").click();
      assert.equal(await page.locator(".rc-route").count(), 2);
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
