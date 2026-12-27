// Run against a local Trunk build. No WebGPU, network, login or saved adventure needed.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const dist = resolve(process.argv[2] ?? "crates/pyren3d-viewer/dist");
const html = (await readFile(join(dist, "index.html"), "utf8"))
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });

async function setup(page, mobile) {
  page.setDefaultTimeout(7500);
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    const file = url.pathname.slice(1);
    if (url.origin !== "http://localhost" || file.includes("..")) return route.abort();
    if (!file) return route.fulfill({ contentType: "text/html", body: html });
    return route.fulfill({ path: join(dist, file) }).catch(() => route.abort());
  });
  await page.goto("http://localhost/#accueil");
  await page.evaluate(async mobile => {
    document.body.hidden = false;
    if (mobile) (await import("./mobile.js")).installMobile();
    const { mountHome } = await import("./home.js");
    const unexpected = () => { throw Error("Unexpected viewer or athlete profile"); };
    // Trail loads the 3D world. Stop at its loading screen in this WebGPU-free test.
    await mountHome(mobile, () => {
      if (location.hash === "#course") return false;
      if (location.hash !== "#parapente") return unexpected();
      // test-wing-massif covers the underlying engine. This fixture also
      // exercises navigation to the original optional precision course.
      document.documentElement.dataset.renderMode = "2d";
      window.pyren3dCourse = () => JSON.stringify({
        sites: ["La Renclusa", "La Picada"], target: { name: "Villamuerta" }, range: 1287,
        point: { x: 2727, y: 1153 }, heading: 24, year: 2026, month: 6, day: 27,
        minute: 660, sunrise: 382, sunset: 1299,
      });
      window.__pyren3dReady = true;
    }, unexpected);
  }, mobile);
}

async function fromHome(page, press, mobile) {
  for (const [name, links] of [
    ["Modes de jeu", ["#aventure", "#competitions", "#vallee/recits"]],
    ["Disciplines", ["#course", "#escalade", "#alpinisme", "#parapente"]],
  ]) {
    const group = page.getByRole("region", { name, exact: true });
    assert.deepEqual(await group.getByRole("link").evaluateAll(items => items.map(a => a.hash)), links);
  }
  await press(".hm-prepare");
  await page.locator("#world-loading[open]").waitFor();
  assert.equal(new URL(page.url()).hash, "#course");
  assert.equal(await page.locator("#world-loading h2").textContent(), "Trail");
  await press("#world-loading button");
  await press(".hm-climb");
  await press("#prairie-climb [data-op=leave]");
  await press(".hm-alpine");
  const alpine = key => press(`#alpine-school [data-alp="${key}"]`);
  await alpine("1");
  await alpine("go");
  await alpine("back");
  await alpine("turn");
  await alpine("go");
  await page.getByText("Repli réussi", { exact: true }).waitFor();
  await alpine("retry");
  for (let i = 0; i < 10; i++) {
    if (i === 5 || i === 7) await alpine("rest");
    await alpine("go");
  }
  await page.getByText("Cordée de retour !", { exact: true }).waitFor();
  await alpine("exit");

  // Advance the clock by at most one physics tick at a time. Exercise the
  // actual generated WASM, including the speed check at touchdown.
  await page.clock.install({ time: new Date("2026-06-01T10:00:00Z") });
  await page.clock.pauseAt(new Date("2026-06-01T10:00:01Z"));
  const wing = key => press(`#wing-school [data-wing="${key}"]`);
  await press(".hm-wing");
  await press("#massif-flight [data-do=next]");
  assert.equal(await page.locator(".wing-place h2").textContent(), "La Picada");
  assert.ok(await page.locator(".wing-map").isVisible());
  // If the player returns to the slope during a slow download, the
  // optional exercise must not take over the screen when it completes.
  const download = Promise.withResolvers();
  await page.route("**/sports/wing.js", async route => {
    await download.promise;
    await route.fallback();
  }, { times: 1 });
  await press("#massif-flight header [data-do=help]");
  await press("#massif-flight [data-do=precision]");
  await press("#massif-flight header [data-do=help]");
  download.resolve();
  await page.locator("#massif-flight [data-do=precision]:enabled").waitFor({ state: "attached" });
  assert.equal(await page.locator("#wing-school").count(), 0);
  await press("#massif-flight header [data-do=help]");
  await press("#massif-flight [data-do=precision]");
  await wing("start");
  await page.keyboard.down("Space");
  await page.clock.fastForward(150);
  await page.keyboard.up("Space");
  await page.locator("#wing-school[data-screen=result]").waitFor();
  await wing("retry");
  await wing("pause");
  await page.clock.fastForward(3000);
  await wing("resume");
  const touch = mobile && await page.context().newCDPSession(page);
  let braking = false;
  const dialog = page.locator("#wing-school");
  for (let i = 0; i < 305; i++) {
    await page.clock.fastForward(200);
    if (await dialog.getAttribute("data-screen") === "result") break;
    if (!braking && await dialog.getAttribute("data-flare") != null) {
      braking = true;
      if (touch) {
        const { x, y, width, height } = await dialog.locator("[data-stick=brake]").boundingBox();
        await touch.send("Input.dispatchTouchEvent", {
          type: "touchStart", touchPoints: [{ x: x + width / 2, y: y + height / 2 }],
        });
      } else await page.keyboard.down("ArrowDown");
    }
  }
  if (touch) await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  else await page.keyboard.up("ArrowDown");
  assert.ok(braking);
  assert.match(await dialog.innerText(), /Vol réussi/);
  assert.match(await dialog.innerText(), /dans la cible/);
  assert.match(await dialog.innerText(), /3 \/ 3 anneaux/);
  await wing("courses");
  await press("#wing-school [data-course='2']");
  await wing("back");
  await page.locator(".hm-landing").waitFor();
  assert.equal(await page.locator("#home dialog").count(), 0);
  await page.clock.resume();
}

async function atHut(page, press) {
  // Exercise the guardian's actual nested dialogs against a read-only HUD.
  await page.reload();
  await page.evaluate(async () => {
    document.body.hidden = false;
    document.documentElement.dataset.renderMode = "2d";
    document.body.dataset.adventure = "";
    document.body.dataset.account = "practice-fixture";
    document.querySelector("#home").hidden = true;
    document.body.insertAdjacentHTML("beforeend", '<div id="rh-stats-info"></div><div id="rh-destination"></div><div id="rh-passage" hidden></div>');
    const { adventureDesk } = await import("./adventure.js");
    window.pyren3dCourse = raw => {
      const { action, op } = JSON.parse(raw);
      if (action === "wing-school") return JSON.stringify({
        sites: ["La Renclusa"], target: { name: "Villamuerta" }, range: 1287,
        point: { x: 2727, y: 1153 }, heading: 24, year: 2026, month: 6, day: 27,
        minute: 660, sunrise: 382, sunset: 1299,
      });
      if (op !== "info") throw Error("Unexpected command " + op);
      return JSON.stringify({
        avatar: { skin: 0, hair: 0, shorts: 0 }, status: { room: true }, journey: { drops: 300 },
        here: { guarded: true, name: "Hospice de France" }, pack: { items: [], shop: [] }, offers: [],
      });
    };
    adventureDesk();
    const controls = document.querySelector("#av-quick");
    controls.insertAdjacentHTML("beforeend", '<button data-av="advice">Gardien</button>');
    controls.querySelector("[data-av=advice]").click();
  });
  await press("details:has([data-av=practice]) summary");
  await press("[data-id=alpinisme]");
  await press("#alpine-school [data-alp=leave]");
  await press("[data-id=parapente]");
  await press("#massif-flight header [data-do=close]");
  assert.ok(await page.locator("#av-dialog[open] [data-id=alpinisme]").isVisible());
  assert.equal(await page.locator("#wing-school, #massif-flight, #alpine-school").count(), 0);
}

try {
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    const mobile = width === 390;
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: mobile, isMobile: mobile, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const press = selector => mobile ? page.locator(selector).tap() : page.locator(selector).click();
    await setup(page, mobile);
    await fromHome(page, press, mobile);
    await atHut(page, press);
    assert.deepEqual(errors, []);
    console.log("OK · accueil, repli et sommet, décollage et posé, retour chez le gardien", width, height);
    await page.close();
  }
} finally {
  await browser.close();
}
