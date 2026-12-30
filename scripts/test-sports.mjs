// Run against a local Trunk build. No WebGPU, network, login or saved adventure needed.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const dist = resolve(process.argv[2] ?? "crates/pyren3d-viewer/dist");
const controlTimeout = 7500;
const html = (await readFile(join(dist, "index.html"), "utf8"))
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "");
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  // Keep the 3D interaction tests on the hardware renderer on macOS.
  args: process.platform === "darwin" ? ["--enable-gpu", "--use-angle=metal"] : [],
});

async function setup(page, mobile) {
  page.setDefaultTimeout(controlTimeout);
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

async function bigWall(page, press, mobile) {
  const wall = page.locator("#prairie-climb.big-wall");
  await wall.locator("canvas:first-child").waitFor();
  const action = op => press(`#prairie-climb [data-wall=${op}]:visible`);
  const kit = op => press(`#prairie-climb [data-kit=${op}]`);
  const choose = (name, value) => press(`#prairie-climb input[name=${name}][value="${value}"]`);
  const weight = () => wall.locator(".bw-kit output").innerText();
  const tip = () => wall.locator(".pc-tip").innerText();
  const meta = () => wall.locator(".bw-meta").innerText();
  const view = async mode => {
    await page.locator(`#prairie-climb[data-view="${mode}"] .bw-overview[data-image=ready]`).waitFor();
    assert.equal(await wall.locator(`[data-wall=${mode}]`).getAttribute("aria-pressed"), "true");
  };
  await wall.locator(".kit-art img").evaluate(img => img.decode());
  assert.equal(await wall.locator(".kit-caption select").inputValue(), "zirben-david");
  await kit("preview");
  const preview = wall.locator(".kit-scan");
  await preview.evaluate(img => img.decode());
  assert.match(await preview.getAttribute("src"), /zirben-david.webp/);
  // Software WebGL can still be compiling a visible canvas. Allow the
  // compositor to finish both views, keeping the in-game timings intact.
  page.setDefaultTimeout(30000);
  await kit("start");
  const scene = wall.locator(".bw-webgl");
  const back = await scene.screenshot();
  const session = mobile && await page.context().newCDPSession(page);
  const touch = (type, ...touchPoints) => session.send("Input.dispatchTouchEvent", { type, touchPoints });
  const drag = async (x, y, tx, ty) => {
    if (mobile) {
      await touch("touchStart", { x, y });
      await touch("touchMove", { x: tx, y: ty });
      await touch("touchEnd");
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(tx, ty, { steps: 4 });
      await page.mouse.up();
    }
  };
  const click = (x, y) => mobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);
  assert.equal(await wall.locator("[data-wall=hint]").count(), 0);
  for (const mode of ["profile", "eyes", "void", "rear"]) {
    await action(mode);
    assert.equal(await wall.locator(`[data-wall=${mode}]`).getAttribute("aria-pressed"), "true");
    if (mode === "profile") assert.ok(!back.equals(await scene.screenshot()));
  }
  await drag(...(mobile ? [322, 310, 116, 254] : [895, 390, 424, 320]));
  assert.match(await tip(), /Orbite libre/);
  await action("rear");
  // The exercise starts above a clipped quickdraw. It must keep swinging
  // across a pause, allow a new grasp and restore the untouched solo run.
  await action("rope");
  await action("pendulum");
  await action("fall");
  const grab = wall.locator("[data-wall=grab]");
  await wall.locator("[data-wall=grab]:enabled").waitFor();
  assert.match(await meta(), /kN/);
  await action("right");
  await action("haul");
  await action("forces");
  assert.match(await wall.locator(".pc-overlay").innerText(), /Maximum · [1-9]/);
  const paused = await meta();
  await page.waitForTimeout(100);
  assert.equal(await meta(), paused);
  await action("resume");
  for (let i=0; i<10 && await grab.isVisible(); i++) {
    if (await grab.isEnabled()) await action("grab");
    await page.waitForTimeout(380);
  }
  await wall.locator(".pc-tip", { hasText: "Quatre appuis retrouvés" }).waitFor();
  assert.match(await meta(), /Corde à/);
  await action("pause");
  await action("stop-trial");
  assert.match(await meta(), /Sans ancrage/);
  // Dropping a shoe leaves it swinging until the climber actively reaches
  // back. Opening the force panel must not restore a fourth support.
  await click(...(mobile ? [80, 590] : [525, 568]));
  await wall.locator("[data-wall=recover]").waitFor();
  await action("balance");
  const shoe = wall.locator(".bw-forces tbody tr").nth(2);
  assert.match(await shoe.innerText(), /Pied gauche\s+0 N\s+0 N/);
  await action("resume");
  if (mobile) await action("recover");
  else await page.keyboard.press("Space");
  await wall.locator(".pc-tip", { hasText: "Appui repris" }).waitFor();
  await wall.locator("[data-wall=recover]").waitFor({ state: "hidden" });
  // A bolt can be close enough to a hand to share its touch area.
  await action("anchor");
  const bolt = mobile ? [244, 326] : [695, 291];
  await click(...bolt);
  await action("place");
  await click(...bolt);
  assert.equal(await wall.locator("[data-wall=clip]").innerText(), "Fixer la corde");
  await action("resume");
  await action("balance");
  assert.equal(await wall.locator(".bw-forces tbody tr").count(), 4);
  assert.match(await wall.locator(".bw-forces").innerText(), / N/);
  await action("resume");
  // Reach for the same measured lip, changing only the direction in
  // which the belt was moved. Hold the hand off the rock in both trials.
  const [hipX, hipY] = mobile ? [199, 487] : [649, 460];
  const [x,y,tx,ty] = mobile ? [142, 375, 180, 228] : [590, 343, 629, 190];
  for (const sign of [-1, 1]) {
    await drag(hipX, hipY, hipX + sign * 42, hipY);
    assert.match(await tip(), /Bassin déplacé/);
    if (mobile) {
      await touch("touchStart", {x,y});
      await touch("touchMove", {x:tx,y:ty});
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(tx, ty);
    }
    if (sign < 0) await wall.locator(".pc-tip", { hasText: "Aucune corde fixée" }).waitFor();
    else {
      await page.waitForTimeout(800);
      await wall.locator(".pc-tip", { hasText: "Relâche à 2,0 m" }).waitFor();
    }
    if (mobile) await touch("touchEnd");
    else await page.mouse.up();
  }
  assert.match(await tip(), /Appui chargé/);
  await action("map");
  await action("near");
  await wall.locator("[data-wall=near]:disabled").waitFor();
  await action("far");
  const meters = () => wall.locator(".bw-stats strong").textContent();
  const altitude = await meters();
  await action("far");
  await view("drone");
  await action("far");
  await view("atlas");
  await drag(...(mobile ? [190, 340, 310, 460] : [690, 340, 890, 460]));
  await view("atlas");
  // A fast pan must not swallow the next tap. Recenter takes the atlas
  // from one zoom step short of its widest scale to the actual limit.
  await wall.locator("[data-wall=far]:enabled").waitFor();
  await action("center");
  await wall.locator("[data-wall=far]:disabled").waitFor();
  await press("#prairie-climb .bw-overview");
  await view("drone");
  await action("near");
  await view("wall");
  await press("#prairie-climb .bw-overview");
  assert.match(await tip(), /suivre le profil/);
  await action("return");
  assert.equal(await meters(), altitude);
  if (mobile) {
    // Both touches start off the climber. A pinch must not place a bolt.
    for (let i = 0; i < 2; i++) {
      await touch("touchStart", {x: 40, y: 190}, {x: 350, y: 190});
      await touch("touchMove", {x: 166, y: 190}, {x: 224, y: 190});
      await touch("touchEnd");
      if (!i) await view("wall");
    }
  } else {
    await page.mouse.move(640, 380);
    await page.mouse.wheel(0, 100);
    await page.mouse.wheel(0, 600);
    await view("wall");
    for (let i = 0; i < 3; i++) await page.mouse.wheel(0, 170);
  }
  await view("atlas");
  await action("return");
  assert.equal(await meters(), altitude);
  await action("routes");
  page.setDefaultTimeout(controlTimeout);
  await action("cliff-eperon");
  assert.equal(await weight(), "11,1 kg");
  await choose("shoes", "precision");
  await choose("rack", 6);
  await choose("sleep", "none");
  await press("#prairie-climb input[name=lamp]");
  assert.equal(await weight(), "5,5 kg");
  await wall.locator(".kit-art img").evaluate(img => img.decode());
  assert.match(await wall.locator(".kit-art img").getAttribute("src"), /kit-light.webp/);
  await wall.locator(".bw-kit select").selectOption("ombree");
  assert.match(await wall.locator(".kit-details").innerText(), /360/);
  await wall.locator(".bw-kit select").selectOption("eperon");
  await choose("sleep", "ledge");
  assert.equal(await weight(), "10,3 kg");
  await kit("start");
  assert.match(await meta(), /10,3 kg/);
  const point = mobile ? [90, 326] : [520, 279];
  await click(...point);
  await action("place");
  assert.match(await meta(), /Corde libre/);
  await click(...point);
  assert.match(await wall.locator(".pc-overlay").innerText(), /6 \/ 6/);
  await action("clip");
  assert.match(await meta(), /Corde à/);
  await action("bag");
  await action("drop");
  if (mobile) {
    // Keep the left hand on the new hold while the second finger shifts
    // the hip, then cancel both before committing the stance.
    const hand = { x: 166, y: 240, id: 1 }, hip = { x: 198, y: 412, id: 2 };
    const initial = await wall.locator(".bw-stats strong").innerText();
    await touch("touchStart", { ...hand, x: 153, y: 351 });
    await touch("touchMove", hand);
    await wall.locator(".pc-tip", { hasText: "Relâche" }).waitFor();
    await touch("touchStart", hand, hip);
    await touch("touchMove", hand, { ...hip, y: hip.y - 36 });
    await wall.locator(".pc-tip", { hasText: "Centre de gravité" }).waitFor();
    await touch("touchCancel");
    assert.equal(await wall.locator(".bw-stats strong").innerText(), initial);
    assert.match(await tip(), /annulé/);
  }
  await drag(...(mobile ? [195, 440, 220, 420] : [640, 378, 665, 358]));
  assert.match(await tip(), /Bassin déplacé/);
  await drag(...(mobile ? [153, 351, 166, 240] : [595, 291, 611, 169]));
  assert.match(await tip(), /Appui chargé/);
  // Choose the next contact explicitly with the keyboard on each move.
  for (const [member, index] of [[3,1],[2,3],[4,2],[1,3],[3,1],[2,3],[4,1],[1,3]]) {
    await page.keyboard.press("Digit" + member);
    for (let i = 0; i < index; i++) await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
  }
  await action("sleep");
  assert.match(await wall.locator(".pc-overlay").innerText(), /Rejoins-le/);
  await action("resume");
  await action("descend");
  await action("fetch");
  await action("take");
  assert.match(await meta(), /Sac porté/);
  await action("sleep");
  await action("eight");
  await action("wake");
  assert.match(await wall.locator("time").innerText(), /15:/);
  await action("pause");
  await action("restart");
  await choose("rack", 24);
  await kit("back");
  assert.match(await meta(), /10,3 kg/);
  assert.match(await wall.locator("time").innerText(), /15:/);
  await action("routes");
  await action("cliff-neve");
  await choose("sleep", "none");
  await kit("start");
  await action("sleep");
  assert.match(await wall.locator(".pc-overlay").innerText(), /sans couchage/);
  await action("resume");
  assert.match(await wall.locator(".pc-route").innerText(), /720/);
  const height = await wall.locator(".bw-stats strong").innerText();
  await action("map");
  await action("drone");
  await view("drone");
  await action("atlas");
  await view("atlas");
  await action("wall");
  await press("#prairie-climb .bw-overview");
  assert.match(await tip(), /Observation/);
  await action("return");
  assert.equal(await wall.locator(".bw-stats strong").innerText(), height);
  await action("routes");
  await action("cliff-elcap");
  await kit("start");
  assert.match(await wall.locator(".pc-route").innerText(), /868/);
  const start = await wall.locator(".bw-stats strong").innerText();
  await action("map");
  await page.keyboard.press("-");
  await view("drone");
  await action("atlas");
  await view("atlas");
  await action("drone");
  await view("drone");
  await press("#prairie-climb .bw-overview");
  // The tighter portrait crop centres on the route rather than the image.
  assert.ok((await tip()).startsWith(mobile ? "Observation à 400,0 m" : "Observation à 399,0 m"));
  await action("return");
  await action("map");
  await action("near");
  await press("#prairie-climb .bw-overview");
  const observation = await tip();
  assert.match(observation, /Observation/);
  await drag(...(mobile ? [190, 340, 190, 495] : [690, 340, 690, 495]));
  assert.notEqual(await tip(), observation);
  await action("return");
  assert.equal(await wall.locator(".bw-stats strong").innerText(), start);
  await action("routes");
  await action("school");
}

async function climb(page, press, mobile) {
  const wall = page.locator("#prairie-climb");
  await wall.locator("canvas").waitFor();
  const gestures = () => wall.locator(".pc-height b").textContent();
  const action = op => press(`#prairie-climb [data-op=${op}]`);
  // First left hand, then left foot on Premiers pas. No camera movement
  // while probing, even if the body shifts or the player changes their mind.
  if (mobile) {
    const session = await page.context().newCDPSession(page);
    const touch = (type, ...touchPoints) => session.send("Input.dispatchTouchEvent", { type, touchPoints });
    const hand = { x: 146, y: 249, id: 1 };
    const pull = { ...hand, y: hand.y + 40 };
    const hip = { x: 193, y: 405, id: 2 };
    await touch("touchStart", hand);
    await touch("touchMove", pull);
    await wall.locator(".pc-tip", { hasText: "chausson" }).waitFor();
    await touch("touchStart", pull, hip);
    const slider = wall.locator("input");
    const initial = await slider.inputValue();
    await touch("touchMove", pull, { ...hip, x: hip.x + 42 });
    await page.waitForFunction(value => document.querySelector("#prairie-climb input").value !== value, initial);
    await touch("touchCancel");
    assert.equal(await gestures(), "0 gestes");
    await action("pause");
    await action("retry");
    await touch("touchStart", hand);
    await touch("touchMove", pull);
    await touch("touchMove", { ...hand, x: 157, y: 476 });
    await touch("touchEnd");
  } else {
    await page.mouse.move(580, 142);
    await page.mouse.down();
    await page.mouse.move(580, 90);
    await page.mouse.up();
    assert.equal(await gestures(), "0 gestes");
    assert.match(await wall.locator(".pc-tip").innerText(), /glisse/);
    await page.mouse.move(580, 142);
    await page.mouse.down();
    await page.mouse.move(580, 162);
    // A fast stroke can skip the entire pressure arc between pointer events.
    await page.mouse.move(593, 425);
    assert.equal(await gestures(), "0 gestes");
    await page.mouse.up();
  }
  assert.equal(await gestures(), "2 gestes");
  assert.match(await wall.locator(".pc-tip").innerText(), /enchaînés/);
  await action("pause");
  await action("retry");
  await page.keyboard.down("Space");
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("f");
  await page.keyboard.up("Space");
  assert.equal(await gestures(), "2 gestes");
  await action("routes");
  await press("#prairie-climb [data-route='3']");
  assert.equal(await gestures(), "0 gestes");
  assert.equal(await wall.locator(".pc-route strong").textContent(), "Le Fil du vent");
  await action("guide");
  assert.equal(await wall.locator("[data-op=guide]").getAttribute("aria-pressed"), "false");
  await action("leave");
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
  await bigWall(page, press, mobile);
  await climb(page, press, mobile);
  // Neither leaving the gear screen nor going straight to the school
  // requires a current climber or a rope.
  await press(".hm-climb");
  await press("#prairie-climb [data-kit=back]");
  await press(".hm-climb");
  await press("#prairie-climb [data-kit=school]");
  await press("#prairie-climb.prairie [data-op=leave]");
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
  assert.ok(await page.locator('[data-av="practice"][data-id="alpinisme"]').isVisible());
  assert.equal(await page.locator("#av-dialog details").count(), 0);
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
    console.log("OK · accueil, escalade main et pied, repli et sommet, décollage et posé, retour chez le gardien", width, height);
    await page.close();
  }
} finally {
  await browser.close();
}
