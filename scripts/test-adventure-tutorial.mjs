// Exercise the actual tutorial surface without a game account or network.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, webkit } from "playwright";

const viewer = new URL("../crates/pyren3d-viewer/", import.meta.url);
for (const [engine, width, height] of [[chromium, 1280, 800], [webkit, 360, 640], [chromium, 740, 360]]) {
  const browser = await engine.launch();
  try {
    const mobile = width < 800;
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: mobile, isMobile: mobile });
    page.setDefaultTimeout(4000);
    await page.route("**/*", async route => {
      const file = new URL(route.request().url()).pathname.slice(1);
      if (!file) return route.fulfill({ contentType: "text/html", body: `
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <link rel="stylesheet" href="adventure.css"><link rel="stylesheet" href="adventure-tutorial.css">
        <body data-account="alice" data-adventure ${mobile ? "data-mobile" : ""}>
          <dialog id="av-dialog" class="av-dialog" data-book><header>Carnet</header><div class="av-scroll">Journal</div></dialog>` });
      if (!/^adventure(-tutorial|-guide)?\.(js|css)$/.test(file)) return route.abort();
      return route.fulfill({ contentType: file.endsWith(".js") ? "text/javascript" : "text/css",
        body: await readFile(new URL(file, viewer)) });
    });
    await page.goto("https://guide.test/");
    await page.evaluate(async () => {
      const { mountTutorial } = await import("./adventure-tutorial.js");
      const dialog = document.querySelector("dialog");
      window.state = { adventure: true, journal: { heading: 150, lifetime: [0, 0] }, camera: "drone", intensity: 65 };
      localStorage.setItem("herisson.guide.v1.alice", JSON.stringify({ mode: "welcome", step: 1, seen: [] }));
      window.avatar = "first";
      window.tutorial = mountTutorial(dialog, name => { window.next = name; }, null, () => {}, () => avatar);
      window.join = (id, created = false) => {
        window.avatar = id;
        dispatchEvent(new CustomEvent("adventure-joined", { detail: { created } }));
        update();
      };
      window.update = () => tutorial.tick(state, dialog.open ? "outings" : "");
      update();
    });
    const panel = page.locator("#av-tutorial");
    const act = name => {
      const button = panel.locator('[data-lesson="' + name + '"]');
      return mobile ? button.tap() : button.click();
    };
    assert.equal(await panel.count(), 0);
    await page.evaluate(() => join("first", true));
    await act("start");
    await act("fold");
    assert.equal(await panel.locator("progress").count(), 0);
    await act("fold");
    // A source seen during the lesson is no longer available when it is suspended.
    await page.evaluate(() => {
      state.quick = { fill: { allowed: true } };
      update();
      state.quick = {};
      update();
    });
    await act("pause");
    assert.equal(await panel.count(), 0);
    assert.deepEqual(await page.evaluate(() => tutorial.progress().seen), []);
    await page.evaluate(() => { tutorial.tick(null); update(); });
    assert.equal(await panel.count(), 0);
    await page.evaluate(() => { tutorial.handle("start"); state.journal.heading += 10; update(); });
    assert.match(await panel.innerText(), /2\/10/);
    // Restore in place, without a tick outside Adventure, as in the sync dialog.
    await page.evaluate(() => join("second"));
    assert.equal(await panel.count(), 0);
    assert.equal(await page.evaluate(() => tutorial.progress().mode), "off");
    await page.evaluate(() => join("first"));
    assert.match(await panel.innerText(), /2\/10/);
    await page.evaluate(() => {
      document.body.dataset.account = "bob";
      join("first");
    });
    assert.equal(await panel.count(), 0);
    await page.evaluate(() => {
      document.body.dataset.account = "alice";
      join("first");
    });
    assert.match(await panel.innerText(), /2\/10/);
    await page.evaluate(() => { tutorial.handle("stop"); state.weather = { label: "Pluie" }; update(); });
    assert.match(await panel.innerText(), /pluie/i);
    await page.evaluate(() => { state.weather = {}; update(); });
    assert.equal(await panel.count(), 0);
    await page.evaluate(() => { state.weather = { label: "Pluie" }; update(); });
    await page.evaluate(() => { tutorial.tick(null); update(); });
    assert.equal(await panel.count(), 0);
    await page.evaluate(() => {
      state.weather = {};
      join("second", true);
      tutorial.handle("stop");
      state.quick = { fill: { allowed: true } };
      update();
    });
    assert.match(await panel.innerText(), /Remplis tes flasques/);
    await act("dismiss");
    await page.evaluate(() => {
      state.quick = {};
      join("third", true);
      tutorial.handle("stop");
      window.peers = peers => {
        dispatchEvent(new CustomEvent("adventure-people", { detail: { peers } }));
        update();
      };
      peers([{ nearby: false, outdoors: true }]);
    });
    assert.equal(await panel.count(), 0);
    await page.evaluate(() => peers([{ nearby: true, outdoors: true }]));
    assert.match(await panel.innerText(), /Faire équipe/);
    await page.evaluate(() => peers([]));
    assert.equal(await panel.count(), 0);
    // The full flask has no refill button after a suspended lesson.
    await page.evaluate(() => {
      join("first");
      tutorial.handle("start");
      for (let i = 0; i < 4; i++) tutorial.handle("skip");
      state.capacity = 0.5;
      state.water = 0.35;
      tutorial.event("drink");
      tutorial.handle("pause");
      state.water = 0.5;
      tutorial.event("fill");
      join("first");
    });
    assert.equal(await page.evaluate(() => tutorial.progress().mode), "paused");
    await page.evaluate(() => tutorial.handle("start"));
    assert.match(await panel.innerText(), /6\/10/);
    await page.evaluate(() => join("first"));
    assert.match(await panel.innerText(), /6\/10/);
    await page.evaluate(() => {
      tutorial.handle("stop");
      tutorial.handle("start");
      for (let i = 0; i < 9; i++) tutorial.handle("skip");
      state.journal.room = "refuge:way/63820853";
      document.querySelector("dialog").showModal();
      update();
    });
    assert.equal(await panel.locator("button").count(), 4);
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1));
    await act("meadow");
    assert.equal(await page.evaluate(() => window.next), "meadow");
    console.log(engine.name(), width, height, "OK");
  } finally {
    await browser.close();
  }
}
