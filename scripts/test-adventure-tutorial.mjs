// Exercise the actual tutorial surface without a game account or network.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, webkit } from "playwright";
import { renderBook } from "../crates/pyren3d-viewer/adventure-carnet.js";

const viewer = new URL("../crates/pyren3d-viewer/", import.meta.url);
const flaskId = "salomon-soft-flask-500-42";
function flaskPage(ui, waterMl = 500, handError) {
  const flask = { id: flaskId, name: "Salomon Soft Flask 500 ml", kind: "bottle",
    qty: 1, slot: "pocket", waterMl, capacityMl: 500, massG: 42 };
  if (handError) Object.assign(flask, { accessible: false, handError });
  const belt = { id: "ceinture-trail-2", kind: "bag", name: "Ceinture", qty: 1, slot: "worn", capacityMl: 2000 };
  const storage = [{ id: belt.id, kind: belt.kind, zones: [
    { slot: "bag", label: "Ceinture", ml: 2000, quick: true },
    { slot: "pocket", label: "Porte-flasque", ml: 500, quick: true },
  ] }];
  return renderBook("pack", {
    here: handError ? null : { guarded: true }, pack: { items: [belt, flask], storage, waterMl, capacityMl: 2000, usedMl: 500, massG: waterMl + 180 },
  }, { section: "pack", ...ui });
}
function loopPage(light, waterMl, daylightS = 0, chargePct = 90) {
  const id = "hospice-loop";
  return renderBook("board", {
    here: { guarded: true, id: "hut" }, status: { room: "hut", size: 1 },
    offers: [{ id, kind: "loop", name: "Boucle de l’Hospice", prize: 0 }],
    journey: { rewards: {} }, fatigue: { legs: 0.1 }, daylightS,
    pack: { light, items: [{ id: "lamp", kind: "lamp", qty: 1, slot: "worn", chargePct, remainingRealS: 600 }] },
  }, { quest: id }, () => ({
    seconds: 300, metres: 1140, up: 22, access: { minimum: 1 },
    supplies: { waterMl, needMl: 250, carbsG: 30, needG: 10 },
  }));
}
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
        <link rel="stylesheet" href="adventure.css"><link rel="stylesheet" href="adventure-character.css">
        <link rel="stylesheet" href="adventure-storage.css"><link rel="stylesheet" href="adventure-tutorial.css">
        <body data-account="alice" data-adventure ${mobile ? "data-mobile" : ""}>
          <dialog id="av-dialog" class="av-dialog" data-book><header><button data-av="back">‹</button>Carnet</header><div class="av-scroll">Journal</div></dialog>` });
      if (!/^(adventure(-tutorial|-guide|-storage|-character|-ui|-time)?|course-ui|live-panel|language)\.(js|css)$/.test(file)) return route.abort();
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
    assert.match(await panel.innerText(), /Carnet › Guide/);
    await act("start");
    assert.equal(await panel.locator("progress").count(), 1);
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
    // The first-route page is also named "start". Visiting it must never
    // opt the player back into the lessons.
    await page.evaluate(() => {
      join("free", true);
      tutorial.handle("stop");
      const dialog = document.querySelector("dialog");
      dialog.showModal();
      tutorial.tick(state, "start");
      dialog.close();
      update();
    });
    assert.equal(await page.evaluate(() => tutorial.progress().mode), "off");
    assert.equal(await panel.count(), 0);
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
    // The field's refill action takes priority over a second floating hint.
    assert.equal(await panel.count(), 0);
    const spring = await page.evaluate(async () => (await import("./adventure-guide.js")).fieldAdvice(state));
    assert.match(spring.detail, /Profite de la source/);
    assert.deepEqual(spring.actions[0], ["water", "Préparer le plein"]);
    await page.evaluate(() => {
      state.quick = {};
      join("third", true);
      tutorial.handle("stop");
      window.peers = peers => {
        dispatchEvent(new CustomEvent("adventure-people", { detail: { online: true, self: "alice", peers } }));
        update();
      };
      peers([{ id: "bob", nearby: false, outdoors: true }]);
    });
    assert.equal(await panel.count(), 0);
    await page.evaluate(() => peers([{ id: "bob", nearby: true, outdoors: true }]));
    assert.match(await panel.innerText(), /Faire équipe/);
    await act("dismiss");
    assert.equal(await page.evaluate(() => tutorial.trailContext().nearby), false);
    await page.evaluate(() => {
      peers([]);
      peers([{ id: "camille", nearby: true, outdoors: true }]);
    });
    assert.equal(await page.evaluate(() => tutorial.trailContext().nearby), true);
    await page.evaluate(() => peers([]));
    assert.equal(await panel.count(), 0);
    // The full flask has no refill button after a suspended lesson.
    await page.evaluate(() => {
      join("first");
      tutorial.handle("start");
      for (let i = 0; i < 4; i++) tutorial.handle("skip");
      state.capacity = 0.5;
      state.water = 0.5;
    });
    const showPack = html => page.evaluate(html => {
      const dialog = document.querySelector("dialog");
      dialog.removeAttribute("data-book");
      dialog.toggleAttribute("data-gear", true);
      dialog.dataset.roster = "pack";
      dialog.querySelector(".av-scroll").innerHTML = html;
      if (!dialog.open) dialog.showModal();
      tutorial.tick(state, "pack");
    }, html);
    const visibleTarget = action => page.waitForFunction(action => {
      const el = document.querySelector("[data-lesson-target]");
      if (el?.dataset.av !== action) return false;
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return r.top >= 0 && r.bottom <= innerHeight && el.contains(hit);
    }, action);
    await showPack(flaskPage({ storage: "ceinture-trail-2", stow: { id: flaskId } }));
    await visibleTarget("pick");
    await showPack(flaskPage({ query: "frontale" }));
    await visibleTarget("clear");
    await showPack(flaskPage({ selected: "ceinture-trail-2" }));
    await visibleTarget("back");
    await showPack(flaskPage());
    assert.match(await panel.innerText(), /Sélectionne ta flasque/);
    assert.equal(await panel.locator("progress").count(), 1);
    await visibleTarget("stow");
    await showPack(flaskPage({ stow: { id: flaskId } }));
    assert.match(await panel.innerText(), /Ouvre la fiche de la flasque/);
    await visibleTarget("pick");
    await showPack(flaskPage({ selected: flaskId }, 500, "Libère une main."));
    await visibleTarget("free-hands");
    await showPack(flaskPage({ selected: flaskId }));
    await visibleTarget("drink");
    await page.evaluate(() => {
      state.water = 0.35;
      tutorial.event("drink");
    });
    await showPack(flaskPage({}, 350));
    await visibleTarget("fill");
    await showPack(flaskPage({ selected: flaskId }, 350));
    const fill = page.locator('.av-detail [data-av="fill"][data-lesson-target]');
    for (const viewport of [{ width, height }, { width: 320, height: 568 }]) {
      await page.setViewportSize(viewport);
      await visibleTarget("fill");
      assert.equal(await fill.innerText(), "Remplir gratuitement tous les contenants");
    }
    await page.setViewportSize({ width, height });
    await page.evaluate(() => {
      const dialog = document.querySelector("dialog");
      dialog.close();
      dialog.removeAttribute("data-gear");
      delete dialog.dataset.roster;
      dialog.toggleAttribute("data-book", true);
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
    for (const [html, action] of [
      [loopPage(0, 500), "light"], [loopPage(0, 500, 0, 0), "quest-pack"], [loopPage(1, 0), "quest-pack"],
      [loopPage(1, 500), "gps"], [loopPage(0, 500, 3600), "gps"],
    ]) {
      await page.evaluate(html => {
        const dialog = document.querySelector("dialog");
        dialog.querySelector(".av-scroll").innerHTML = html;
        dialog.showModal();
        tutorial.tick(state, "board");
      }, html);
      const target = page.locator("[data-lesson-target]");
      assert.equal(await target.getAttribute("data-av"), action);
      assert.doesNotMatch(await target.innerText(), /Partir quand même/);
      if (action === "gps") assert.equal(await target.getAttribute("data-record"), "start");
    }
    await page.evaluate(() => {
      const dialog = document.querySelector("dialog");
      dialog.close();
      dialog.querySelector(".av-scroll").innerHTML = '<button data-av="finish-outing">Terminer et voir le bilan</button>';
      tutorial.handle("stop");
      tutorial.handle("start");
      for (let i = 0; i < 9; i++) tutorial.handle("skip");
      state.journal.room = "refuge:way/63820853";
      state.journal.recording = { paused: true };
      document.querySelector("dialog").showModal();
      update();
    });
    assert.equal(await page.locator("[data-lesson-target]").getAttribute("data-av"), "finish-outing");
    assert.equal(await page.evaluate(() => tutorial.progress().mode), "playing");
    await page.evaluate(() => { state.journal.recording = null; update(); });
    assert.equal(await panel.locator("button").count(), 4);
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1));
    await act("meadow");
    assert.equal(await page.evaluate(() => window.next), "meadow");
    console.log(engine.name(), width, height, "OK");
  } finally {
    await browser.close();
  }
}
