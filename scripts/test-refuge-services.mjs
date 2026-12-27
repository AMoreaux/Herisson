// Exercise the real Adventure panels and the fallback service list without a game account.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const viewer = new URL("../crates/pyren3d-viewer/", import.meta.url);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(5000);
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://hut.test") return route.abort();
    const file = url.pathname.slice(1);
    if (!file) return route.fulfill({ contentType: "text/html", body: `
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <link rel="stylesheet" href="adventure.css"><link rel="stylesheet" href="adventure-room.css">
      <link rel="stylesheet" href="adventure-services.css"><link rel="stylesheet" href="adventure-expeditions.css">
      <link rel="stylesheet" href="adventure-wardrobe.css">
      <body data-adventure><section id="course" hidden></section><div id="rh-stats-info"></div>
      <dialog id="profil-dialog" hidden></dialog>` });
    const root = file.startsWith("supabase/") ? new URL("../", import.meta.url) : viewer;
    if (!/\.(js|css|json|svg)$/.test(file)) return route.abort();
    return route.fulfill({ path: fileURLToPath(new URL(file, root)) });
  });
  await page.goto("https://hut.test/");
  await page.evaluate(async () => {
    const { adventureDesk } = await import("./adventure.js");
    const hut = "refuge:way/63820853";
    const door = { id: hut, ready: true };
    const journal = { position: [0, 0], heading: 0, drops: 300, at: "Hospice de France", door };
    window.cups = 0;
    window.pyren3dCourse = raw => {
      const { op } = JSON.parse(raw);
      if (op === "cup") window.cups++;
      if (op === "enter") Object.assign(journal, { room: hut, door: null });
      if (op === "exit") Object.assign(journal, { room: null, door, lampPct: 15 });
      if (op !== "info") return "{}";
      return JSON.stringify({
        status: journal, journey: { drops: 300, rewards: {} }, offers: [],
        here: journal.room && { id: hut, guarded: true, name: journal.at },
        avatar: { skin: 0, hair: 0, shorts: 0 }, pack: { items: [], shop: [], sipMl: 150 },
      });
    };
    const desk = adventureDesk();
    window.tick = () => desk({ adventure: true, journal });
    tick();
  });
  const room = page.locator("#av-room");
  const dialog = page.locator("#av-dialog");
  const back = dialog.locator('[data-av="back"]');
  const service = key => room.locator('nav [data-av="' + key + '"]').tap();
  await page.locator("#av-goal").tap();
  await page.evaluate(() => tick());
  await page.waitForSelector("#av-room.hut-offline");
  await room.locator("[data-seat]").tap();
  await room.locator("[data-cup]").tap();
  assert.equal(await page.evaluate(() => window.cups), 1);
  assert.match(await room.locator(".hut-life").innerText(), /150 ml bus/);
  await room.locator("[data-topic=pack]").tap();
  await room.locator('[data-maia-actions] [data-av="wardrobe"]').tap();
  await dialog.locator(".av-wardrobe").waitFor();
  await back.tap();
  assert.ok(await dialog.isHidden());
  await room.locator("[data-seat]").tap();
  await room.locator("[data-topic=mission]").tap();
  assert.match(await room.locator(".hut-life").innerText(), /Aucun défi local/);
  await page.keyboard.press("Escape");
  assert.ok(await room.isVisible());
  assert.ok(await room.locator("[data-topics]").isHidden());
  for (const key of ["shop", "pack", "map", "kitchen", "bench", "dorm", "advice", "board"]) {
    await service(key);
    assert.equal(await dialog.locator(".av-notice").textContent(), "", key);
    if (key === "shop") await dialog.locator('[data-av="section"][data-id="reserve"]').tap();
    if (key === "map") {
      await dialog.locator('[data-av="passages"]').tap();
      await back.tap();
      await dialog.locator(".av-map-entry").waitFor();
    }
    if (key === "bench") {
      await dialog.locator('[data-av="dorm"]').tap();
      assert.equal(await back.getAttribute("aria-label"), "Retour au coin du feu");
      await back.tap();
    }
    if (key === "dorm") {
      await dialog.locator("#sleep-hours").press("Home");
      await dialog.locator("#sleep-hours").press("ArrowRight");
      await dialog.locator('[data-av="bench"]').tap();
      await dialog.locator('[data-av="dorm"]').tap();
      assert.equal(await dialog.locator("#sleep-hours").inputValue(), "5");
      assert.match(await dialog.innerText(), /1 min 15 s/);
    }
    assert.equal(await back.getAttribute("aria-label"), "Retour au refuge", key);
    await back.tap();
    assert.ok(await dialog.isHidden(), key);
    assert.ok(await room.isVisible(), key);
  }
  await service("exit");
  const check = page.getByRole("dialog", { name: "Tenue incomplète" });
  await check.getByRole("button", { name: "Annuler" }).tap();
  await check.waitFor({ state: "hidden" });
  assert.ok(await room.isVisible());
  await service("exit");
  await check.getByRole("button", { name: "Partir quand même" }).tap();
  await check.waitFor({ state: "hidden" });
  await page.waitForFunction(() => {
    tick();
    return !document.querySelector("#av-room[open]");
  });
  assert.ok(await room.isHidden());
  assert.ok(await page.locator("#av-goal").isVisible());
  // The headlamp warning outside the hut still leads back to the journal.
  await page.locator('#av-quick [data-av="pack"]').tap();
  assert.equal(await back.getAttribute("aria-label"), "Retour au carnet");
  await back.tap();
  await dialog.locator(".av-pages").waitFor();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
