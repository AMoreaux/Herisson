// Real modal, WebGL assets and controls without a live expedition or account.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const viewer = new URL("../crates/pyren3d-viewer/", import.meta.url);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM,
  args: ["--enable-unsafe-swiftshader"],
});
try {
  for (const [width, height] of [[740, 360], [320, 568], [1120, 720], [390, 844], [568, 320], [480, 320]]) {
    const mobile = width < 800;
    const page = await browser.newPage({
      viewport: { width, height }, hasTouch: mobile, isMobile: mobile,
      reducedMotion: mobile ? "reduce" : "no-preference",
    });
    page.setDefaultTimeout(11000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== "https://hut.test") return route.abort();
      const file = url.pathname.slice(1) || "index.html";
      const directory = file.startsWith("supabase/") ? new URL("../", import.meta.url) : viewer;
      const body = await readFile(new URL(file, directory)).catch(() => null);
      if (!body) return route.abort();
      return route.fulfill({ body, contentType: ({
        html: "text/html", css: "text/css", js: "text/javascript", webp: "image/webp",
      })[file.split(".").pop()] || "application/octet-stream" });
    });
    await page.goto("https://hut.test/");
    await page.evaluate(async () => {
      document.documentElement.removeAttribute("data-launch");
      document.body.hidden = false;
      document.body.setAttribute("data-adventure", "");
      for (const link of document.querySelectorAll("link[rel=css]")) link.rel = "stylesheet";
      const { refugeRoom } = await import("./adventure-room.js");
      window.services = [];
      window.update = refugeRoom(event => {
        const action = event.target.closest("[data-av]")?.dataset.av;
        if (action) services.push(action);
      }, document.createElement("div"));
      window.state = {
        adventure: true, weather: { temp: 12, label: "Soleil" },
        journal: { at: "Hospice de France", room: "refuge:way/63820853", drops: 330, light: 1 },
      };
      update(state, innerWidth < 800);
      if (innerWidth <= 320 || innerHeight <= 360) {
        document.body.dataset.account = "a";
        localStorage.setItem('herisson.guide.v2.["a","b"]', JSON.stringify({mode:"playing",step:5,seen:[]}));
        const { mountTutorial } = await import("./adventure-tutorial.js");
        const guide = mountTutorial(document.createElement("dialog"), () => {}, () => {}, () => {}, () => "b");
        guide.tick(state,"");
      }
    });
    const room = page.locator("#av-room");
    const control = css => room.locator(css);
    const press = css => mobile ? control(css).tap() : control(css).click();
    const marker = key => 'nav [data-av="' + key + '"]';
    await page.waitForSelector("#av-room:not(.hut-loading)");
    assert.equal(await room.evaluate(r => r.classList.contains("hut-offline")), false);
    await control(marker("advice")).waitFor();
    assert.ok(await room.evaluate(r => r.scrollWidth <= r.clientWidth && r.scrollHeight <= r.clientHeight));
    if (width <= 320 || height <= 360) await control("#av-tutorial").waitFor();
    const canvas = control(".hut-stage canvas");
    const list = control("button[data-list]");
    await press("button[data-list]");
    assert.equal(await list.innerText(), "Intérieur");
    assert.ok(await control(marker("advice")).evaluate(b => b === document.activeElement));
    // Scrolling all the way to the exit must leave an accessible return.
    await control(marker("exit")).scrollIntoViewIfNeeded();
    assert.ok(await list.evaluate(b => b.getBoundingClientRect().bottom <= innerHeight));
    await press("button[data-list]");
    assert.ok(await canvas.evaluate(c => c === document.activeElement));
    await press("button[data-list]");
    assert.ok(await control(".hut-stage").evaluate(el => el.scrollTop === 0));
    await page.keyboard.press("Escape");
    assert.equal(await list.innerText(), "Services");
    assert.ok(await canvas.isVisible());
    if (width === 390) {
      // Releasing the second thumb must not stop or redirect the joystick.
      const session = await page.context().newCDPSession(page);
      const touch = (type,...touchPoints) => session.send("Input.dispatchTouchEvent",{type,touchPoints});
      const box = await control(".hut-stick").boundingBox();
      const finger = { x: box.x+box.width/2, y: box.y+6, id: 1 };
      const other = { x: 238, y: 630, id: 2 };
      await touch("touchStart",finger);
      await touch("touchStart",finger,other);
      await touch("touchEnd",other);
      assert.ok(await control(".hut-stick i").evaluate(i => !!i.style.transform));
      await touch("touchEnd");
      await session.detach();
    }
    // The projected sign must move when walking, even with reduced motion.
    const desk = control(marker("advice"));
    const before = await desk.evaluate(b => b.style.getPropertyValue("--x"));
    if (mobile) {
      const joystick = await control(".hut-stick").boundingBox();
      await page.mouse.move(joystick.x+joystick.width/2, joystick.y+5);
      await page.mouse.down();
    } else await page.keyboard.down("z");
    await page.waitForFunction(x =>
      document.querySelector('#av-room nav [data-av="advice"]').style.getPropertyValue("--x") !== x, before);
    if (mobile) await page.mouse.up();
    else await page.keyboard.up("z");
    if (!mobile) {
      await press(marker("advice"));
      await control("[data-stop]").waitFor();
      await page.keyboard.press("Escape");
      assert.deepEqual(await page.evaluate(() => services), []);
      await press(marker("advice"));
      await page.waitForFunction(() => services.includes("advice"));
      assert.deepEqual(await page.evaluate(() => services), ["advice"]);
      await page.keyboard.press("e");
      assert.deepEqual(await page.evaluate(() => services), ["advice", "advice"]);
    }
    if (width === 390) {
      const box = await control(".hut-stage canvas").boundingBox();
      const old = await desk.evaluate(b => b.style.getPropertyValue("--x"));
      await page.touchscreen.tap(box.x + box.width/2, box.y + box.height*.71);
      await page.waitForFunction(x =>
        document.querySelector('#av-room nav [data-av="advice"]').style.getPropertyValue("--x") !== x, old);
    }
    await press("[data-turn]");
    await control("[data-stop]").waitFor({ state: "hidden" });
    for (const key of ["dorm", "bench", "exit"]) await control(marker(key)).waitFor();
    if (width === 390 || !mobile) {
      await press("[data-signs]");
      assert.equal(await control("nav button:visible").count(), 0);
      // Touch the actual upper bunk with the floating sign hidden.
      const [x,y] = await canvas.evaluate(async c => {
        const { viewpoint } = await import("./refuge-walk.js");
        const r = c.getBoundingClientRect();
        const [u,v] = viewpoint([0,2.95],Math.PI,-.105,c.clientWidth,c.clientHeight).project([2.9,-3.37,1.67]);
        return [r.left+u,r.top+v];
      });
      if (mobile) await page.touchscreen.tap(x,y);
      else await page.mouse.click(x,y);
    } else await press(marker("dorm"));
    await page.waitForFunction(() => services.at(-1) === "dorm");
    await press("button[data-list]");
    assert.equal(await control("nav button:visible").count(), 9);
    await press(marker("map"));
    assert.equal(await page.evaluate(() => services.at(-1)), "map");
    await page.evaluate(() => {
      state.journal.busy = 5;
      update(state);
    });
    assert.ok(await control(marker("exit")).isDisabled());
    await page.evaluate(() => {
      state.journal.incident = true;
      update(state);
    });
    assert.equal(await control("nav button:disabled").count(), 9);
    await page.evaluate(() => update(null));
    assert.ok(await room.isHidden());

    if (!mobile) {
      // Missing optional scenery must never lock the player inside the room.
      await page.route("**/huts/common.bin", route => route.abort());
      await page.evaluate(() => {
        state.journal.incident = false;
        state.journal.busy = 0;
        update(state);
      });
      await page.waitForSelector("#av-room.hut-offline");
      await press(marker("exit"));
      assert.equal(await page.evaluate(() => services.at(-1)), "exit");
    }
    assert.deepEqual(errors, []);
    console.log("Refuge", width, height, "OK");
    await page.close();
  }
} finally {
  await browser.close();
}
