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
      <body data-adventure data-mobile style="--top:0px"><section id="course" hidden></section><div id="rh-stats-info"></div>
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
    const journal = { position: [0, 0], heading: 0, drops: 300, at: "Hospice de France", door, climbed: 527.9 };
    window.cups = 0;
    window.rests = [];
    window.pyren3dCourse = raw => {
      const { op, hours, id } = JSON.parse(raw);
      if (["nap", "sleep", "half-board", "camp-sleep", "camp-nap", "pin", "wake"].includes(op))
        window.rests.push([op, hours ?? id ?? null]);
      if (op === "cup") window.cups++;
      if (op === "enter") Object.assign(journal, { room: hut, door: null });
      if (op === "exit") Object.assign(journal, { room: null, door, lampPct: 15 });
      if (op !== "info") return "{}";
      return JSON.stringify({
        status: journal, ascent: journal.climbed, distance: journal.distance, offers: [],
        journey: { drops: 300, rewards: {}, pin: journal.quest, stageGoals: journal.stageGoals,
          expeditionProgress: journal.progress, rescueCost: 100, destination: { name: journal.at } },
        here: journal.room && { id: hut, guarded: true, meal: true, name: journal.at },
        avatar: { skin: 0, hair: 0, shorts: 0 }, pack: { items: [], shop: [], sipMl: 150 },
        campRest: { sleepWalkS: 0, napWalkS: 0 },
      });
    };
    const desk = adventureDesk();
    window.tick = (patch, paused = false) => desk({ adventure: true, paused, journal: Object.assign(journal, patch) });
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
      assert.match(await dialog.innerText(), /1 h 32 min en temps réel/);
    }
    assert.equal(await back.getAttribute("aria-label"), "Retour au refuge", key);
    await back.tap();
    assert.ok(await dialog.isHidden(), key);
    assert.ok(await room.isVisible(), key);
  }
  const warning = page.getByRole("dialog", { name: "Dormir et repartir à zéro ?" });
  // A native dialog becomes hidden before its close event resolves the choice.
  const choiceHandled = () => page.locator("dialog.av-kit-confirm").waitFor({ state: "detached" });
  const rest = key => dialog.locator('[data-av="' + key + '"]').tap();
  const orders = () => page.evaluate(() => window.rests.splice(0));
  await service("dorm");
  await rest("sleep");
  assert.deepEqual(await orders(), [["sleep", 5]]);
  await page.evaluate(() => tick({ rest: { kind: "sleep", remaining: 5400 }, restDuration: 5538, light: 1 }));
  const sky = page.locator("#hut-rest .rest-daylight");
  assert.equal(await sky.evaluate(node => node.style.opacity), "1", "la fenêtre laisse entrer le jour dès le coucher");
  await page.evaluate(() => tick({ rest: { kind: "sleep", remaining: 1 }, light: .1 }));
  assert.equal(await sky.evaluate(node => node.style.opacity), "0", "le compte à rebours ne provoque pas de faux lever du jour");
  await page.locator('#hut-rest [data-av="wake"]').tap();
  assert.deepEqual(await orders(), [["wake", null]]);
  await page.evaluate(() => tick({ rest: null }));
  assert.ok(await dialog.isHidden(), "un réveil anticipé ne montre pas le bilan précédent");
  await page.evaluate(() => tick({ quest: "dplus1500", z2S: 2880, z2TargetS: 3600 }));
  await service("bench");
  assert.match(await dialog.locator("#nap-effects").innerText(), /48 min.*60 min.*D\+/);
  await rest("nap");
  assert.deepEqual(await orders(), [["nap", null]]);
  await page.evaluate(() => tick({ z2S: 0, stageGoals: [{ ascentM: 1000 }] }));
  await service("dorm");
  await rest("sleep");
  assert.match(await warning.innerText(), /D\+ 527 \/ 1 500 m/);
  assert.match(await warning.innerText(), /D\+ 527 \/ 1 000 m/);
  assert.equal(await page.locator(".av-kit-confirm[open]").count(), 1);
  const cancel = warning.getByRole("button", { name: "Annuler" });
  assert.ok(await cancel.evaluate(el => el === document.activeElement));
  await cancel.tap();
  await choiceHandled();
  assert.deepEqual(await orders(), []);
  assert.equal(await dialog.locator("#sleep-hours").inputValue(), "5");
  await rest("half-board");
  const accept = warning.getByRole("button", { name: "Dormir quand même" });
  await accept.tap();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(await orders(), [["half-board", 5]]);
  await page.evaluate(() => tick({ quest: "", distance: 27000, climbed: 1800,
    stageGoals: [{ distanceM: 30000, ascentM: 2000 }] }));
  await service("dorm");
  await rest("sleep");
  assert.match(await warning.innerText(), /27 \/ 30 km.*D\+ 1 800 \/ 2 000 m/);
  await page.keyboard.press("Escape");
  await choiceHandled();
  assert.deepEqual(await orders(), []);
  await back.tap();
  await page.evaluate(() => tick({ quest: "dplus1500", distance: 900, climbed: 527, stageGoals: [] }));
  await service("board");
  await dialog.locator('[data-av="quest"][data-id="dplus1500"]').tap();
  await dialog.getByRole("button", { name: "Abandonner l’expédition" }).tap();
  const abandon = page.getByRole("dialog", { name: "Abandonner l’objectif ?" });
  assert.match(await abandon.innerText(), /gardes ton D\+.*actif/);
  await abandon.getByRole("button", { name: "Annuler" }).tap();
  await choiceHandled();
  assert.deepEqual(await orders(), []);
  await back.tap();
  await dialog.locator('[data-av="quest"][data-id="isard"]').tap();
  await dialog.getByRole("button", { name: "Remplacer l’objectif" }).tap();
  const replace = page.getByRole("dialog", { name: "Remplacer l’objectif ?" });
  assert.match(await replace.innerText(), /gardes ton D\+/);
  await replace.getByRole("button", { name: "Annuler" }).tap();
  await choiceHandled();
  assert.deepEqual(await orders(), []);
  await back.tap();
  await dialog.locator('[data-av="quest"][data-id="dplus1500"]').tap();
  await dialog.getByRole("button", { name: "Abandonner l’expédition" }).tap();
  await abandon.getByRole("button", { name: "Abandonner" }).tap();
  await choiceHandled();
  assert.deepEqual(await orders(), [["pin", ""]]);
  await page.keyboard.press("Escape");
  if (await dialog.isVisible()) await page.keyboard.press("Escape");
  await service("exit");
  const check = page.getByRole("dialog", { name: "Tenue incomplète" });
  await check.getByRole("button", { name: "Annuler" }).tap();
  await choiceHandled();
  assert.ok(await room.isVisible());
  await service("exit");
  await check.getByRole("button", { name: "Partir quand même" }).tap();
  await choiceHandled();
  await page.waitForFunction(() => {
    tick();
    return !document.querySelector("#av-room[open]");
  });
  assert.ok(await room.isHidden());
  assert.ok(await page.locator("#av-goal").isVisible());
  const objective = page.locator('[data-av="field-goal"]');
  assert.match(await objective.innerText(), /Objectif · avant de dormir\s+D\+ 527 \/ 1 500 m/);
  await objective.tap();
  assert.match(await dialog.innerText(), /Encore 973 m D\+/);
  await page.evaluate(() => tick({ climbed: 1499.9 }));
  assert.equal(await dialog.locator("[data-ascent-left]").innerText(), "Encore 1 m D+");
  await page.keyboard.press("Escape");
  await page.locator('#av-quick [data-av="rescue"]').tap();
  assert.match(await dialog.innerText(), /D\+ 1 499 \/ 1 500 m/);
  await page.evaluate(() => tick({ quest: "", climbed: 1500 }));
  assert.doesNotMatch(await dialog.innerText(), /1 500 m/);
  await page.keyboard.press("Escape");
  await page.evaluate(() => tick({ quest: "col:1", progress: { distanceM: 6200, ascentM: 430 },
    objective: { id: "col:1", name: "Port de Vénasque", kind: "col", distance: 300, prize: 20 } }));
  const activity = page.locator("#av-activity");
  await activity.locator('[data-action="details"]').tap();
  await activity.locator('[data-action="abandon"]').tap();
  assert.match(await activity.locator(".av-group-warning").innerText(), /6,2 km.*D\+ 430 m.*prime.*Vénasque/);
  await activity.locator('[data-action="cancel"]').tap();
  assert.deepEqual(await orders(), []);
  await page.evaluate(() => tick({ quest: "", objective: null, progress: null }));
  // The headlamp warning outside the hut still leads back to the journal.
  await page.locator('#av-quick [data-av="pack"]').tap();
  assert.equal(await back.getAttribute("aria-label"), "Retour au carnet");
  await back.tap();
  await dialog.locator(".av-pages").waitFor();
  await page.keyboard.press("Escape");
  await page.evaluate(() => tick({ quest: "dplus1500", climbed: 527, door: null, z2S: 3120,
    camp: { id: "tarp-leger", name: "Tarp", remaining: 0 } }));
  await page.locator("#av-goal").tap();
  assert.match(await dialog.innerText(), /52 min sur 60 min/);
  await rest("camp-nap");
  assert.deepEqual(await orders(), [["camp-nap", "tarp-leger"]]);
  await page.evaluate(() => tick({ rest: { kind: "nap", remaining: 300 } }));
  await page.locator('#av-goal[data-av="wake"]').tap();
  assert.deepEqual(await orders(), [["wake", null]]);
  await page.evaluate(() => tick({ rest: null }));
  await page.locator("#av-goal").tap();
  await rest("camp-sleep");
  await accept.tap();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(await orders(), [["camp-sleep", "tarp-leger"]]);
  await page.evaluate(() => tick({ rest: { kind: "sleep", remaining: 6000 } }, true));
  await page.locator('#av-idle [data-av="wake"]').tap();
  assert.deepEqual(await orders(), [["wake", null]]);
  await page.evaluate(() => tick({ rest: null }));
  assert.ok(await dialog.isHidden());
  // A distress countdown must take precedence even with a confirmation open.
  await page.locator("#av-goal").tap();
  await rest("camp-sleep");
  await warning.waitFor();
  await page.evaluate(() => tick({ distress: { cause: "Froid", remaining: 12 } }));
  assert.ok(await warning.isHidden());
  assert.ok(await dialog.locator('[data-av="call"]').isEnabled());
  assert.deepEqual(await orders(), []);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
