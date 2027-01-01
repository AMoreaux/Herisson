// All requests stay in the test browser.
const { chromium, webkit, devices } = require("playwright");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { join } = require("node:path");
const { readFile } = require("node:fs/promises");

const snapshots = JSON.parse(execFileSync("cargo", [
  "run", "--locked", "--quiet", "-p", "pyren3d-terrain", "--example", "adventure_mobile",
]));

async function exercise(samples) {
  const { adventureDesk } = await import("/adventure.js");
  const cableOrders = [], wallOrders = [];
  let journalReads = 0, schoolKit = false, drops = 300;
  window.setShopBalance = value => {
    drops = value;
    dispatchEvent(new Event("adventure-shop-progress"));
  };
  let thumbnails = 0, hidden = 0, comparisons = 0, visits = 0, north = 0, toggles = 0;
  const clear = CanvasRenderingContext2D.prototype.clearRect;
  const draw = CanvasRenderingContext2D.prototype.drawImage;
  CanvasRenderingContext2D.prototype.drawImage = function (...args) {
    if (this.canvas.dataset.product) thumbnails++;
    return draw.apply(this, args);
  };
  CanvasRenderingContext2D.prototype.clearRect = function (...args) {
    if (this.canvas.dataset.product) thumbnails++;
    if (this.canvas.closest(".av-detail") && !this.canvas.getClientRects().length) hidden++;
    return clear.apply(this, args);
  };
  window.pyren3dCourse = raw => {
    const { op, view, id } = JSON.parse(raw);
    if (op === "preview" && JSON.parse(raw).wall === "bypass") return JSON.stringify({access:{reason:"Détour fermé"}});
    if (op === "school-kit") {
      schoolKit = JSON.parse(raw).reserve;
      return "{}";
    }
    if (op === "wall-plan") return JSON.stringify({ length: 31, gain: 23, seconds: 650, equipped: true });
    if (op === "sacs-map") return JSON.stringify({
      xy: [-6588.65, -4540.09], name: "Sacs · Catalogue",
      routes: samples.routes,
    });
    if (op === "rock") {
      wallOrders.push(JSON.parse(raw).rock);
      return "{}";
    }
    if (op === "sacs") {
      cableOrders.push(JSON.parse(raw).forward);
      return "{}";
    }
    if (op === "compare") {
      comparisons++;
      return JSON.stringify({ before: {}, after: {}, wait: 0 });
    }
    if (op === "explore-view") {
      toggles++;
      return "{}";
    }
    if (op === "map-north") {
      north++;
      return "{}";
    }
    if (op === "visited") {
      const places = [
        { id: "hut", name: "Hospice", kind: "refuge", distance: 45, visited: true },
        { id: "peak", name: "Aneto", kind: "sommet", legendary: true, distance: 7000, referenceOnly: true },
        { id: "cordier", name: "Pico Cordier", kind: "sommet", alt: 3266, distance: 6500, referenceOnly: true },
        { id: "perdiguero", name: "Pico Perdiguero", kind: "sommet", alt: 3222, visited: visits > 0 },
        { id: "point", name: "Pointe 2293", kind: "sommet", alt: 2293, distance: 800, referenceOnly: true },
        { id: "fog", name: "La Rencluse", kind: "refuge", distance: 6000, referenceOnly: true },
      ];
      if (id) return JSON.stringify({ place: places.find(p => p.id === id) });
      visits++;
      return JSON.stringify({ places });
    }
    if (view === "passport") {
      journalReads++;
      const passage = { route: "Le Rideau bleu", at: 100, seconds: 118, relays: 1, relayS: 18,
        stoppedS: 0, climbM: 18.5, downclimbM: 18.5, rappelM: 0, outcome: "returned" };
      const earlier = { ...passage, at: 90, route: "Le Pilier roux", relayS: 30 };
      return JSON.stringify({ status: journal, journey: {}, climbs: journal.climbRev ? [passage, earlier] : [] });
    }
    if (view === "map") throw Error("Unexpected full map request");
    return JSON.stringify({
      avatar: { skin: 0, hair: 0, shorts: 0 }, status: {}, journey: { drops, schoolKit }, offers: [],
      here: { guarded: true, name: "Hospice de France" }, pack: samples[view],
    });
  };
  document.body.insertAdjacentHTML("beforeend", '<div id="rh-destination"></div><div id="rh-passage" hidden><div><b></b><small></small><progress max="100"></progress></div></div>');
  const tick = adventureDesk();
  const at = selector => document.querySelector(selector);
  const controls = at("#av-quick");
  controls.hidden = false;
  controls.insertAdjacentHTML("beforeend", '<button data-av="shop">Boutique</button><button data-av="pack">Équipement</button><button data-av="advice">Gardien</button>');
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  async function settle() {
    await frame();
    await frame();
    await frame();
  }
  const times = {};
  async function measure(key, selector) {
    const start = performance.now();
    at(selector).click();
    document.body.getBoundingClientRect();
    (times[key] ??= []).push(performance.now() - start);
    await settle();
  }
  await import("/adventure-avatar.js");
  at("#av-quick [data-av=shop]").click();
  await settle();
  // IntersectionObserver can run after several animation frames on a busy runner.
  for (let i = 0; (!thumbnails || at('[data-product][data-studio="loading"]')) && i < 120; i++) await frame();
  if (!at('[data-product][data-studio="ready"]') || at('[data-product][data-studio]:not([data-studio="ready"])'))
    throw Error("Incomplete Blender thumbnails");
  const first = at(".av-grid button");
  const initial = thumbnails;
  for (let i = 0; i < 12; i++) {
    await measure("pick", ".av-grid button");
    if (!at("[data-selected] .av-detail[data-item]")) throw Error("Missing detail");
    await measure("back", "#av-dialog [data-av=back]");
    if (at("[data-selected]")) throw Error("Missing grid");
  }
  const kept = first === at(".av-grid button");
  const repeated = thumbnails - initial;
  for (let i = 0; i < 9; i++) {
    await measure("pack", "#av-quick [data-av=pack]");
    await measure("shop", "#av-quick [data-av=shop]");
  }
  const medianMs = {};
  for (const [key, values] of Object.entries(times)) {
    const sorted = values.slice(1).sort((a, b) => a - b);
    medianMs[key] = Number(sorted[Math.floor(sorted.length / 2)].toFixed(2));
  }
  at('#av-dialog [data-av=close]').click();
  await settle();
  const retained = document.querySelectorAll("#av-dialog canvas").length;
  const journal = { drops: 300, position: [0, 0], heading: 0, lampPct: 15,
    goal: { name: "Hospice", distance: 900, bearing: 52 } };
  const live = { adventure: true, journal };
  tick(live);
  await settle();
  const observer = new MutationObserver(() => {});
  observer.observe(document.body, { subtree: true, attributes: true, childList: true });
  for (let i = 0; i < 500; i++) {
    journal.position = [i, 0];
    journal.goal.distance = 900 - i;
    tick(live);
  }
  const moving = observer.takeRecords().length;
  for (let i = 0; i < 500; i++) tick(live);
  let idle = observer.takeRecords().length;
  journal.recording = { seconds: 62, meters: 100, up: 20, down: 0, paused: true, profile: [[0, 1000], [100, 1020]] };
  tick(live);
  if (at('#rh-stats-info [data-action="resume"]').hidden) throw Error("Missing resume action");
  observer.takeRecords();
  for (let i = 0; i < 500; i++) tick(live);
  idle += observer.takeRecords().length;
  delete journal.recording;
  tick(live);
  observer.disconnect();
  const metrics = { medianMs, initial, repeated, kept, hidden, comparisons, moving, idle, retained };
  const mapSwitch = at("#av-map-switch");
  if (!mapSwitch.hidden) throw Error("Explorer visible outside the map");
  at(".av-dial").click();
  if (toggles !== 1 || at(".av-dial span").textContent !== "Carte") throw Error("Missing map toggle");
  live.camera = "map";
  journal.rev = 1;
  tick(live);
  if (mapSwitch.hidden) throw Error("Explorer missing on the map");
  observer.observe(mapSwitch, { attributes: true, attributeFilter: ["hidden"] });
  tick(live);
  if (observer.takeRecords().length) throw Error("Explorer visibility rewritten on unchanged map");
  observer.disconnect();
  // The HUD can refresh between two map frames. Keep the last projection
  // and focus when a summit changes from a reference to a visited place.
  const perdiguero = at("#av-visit-perdiguero");
  if (!perdiguero.matches(".av-identified")) throw Error("Missing unvisited peak");
  perdiguero.style.cssText = "--pin-x:50px;--pin-y:80px;visibility:visible";
  perdiguero.focus({ preventScroll: true });
  journal.rev++;
  tick(live);
  if (visits !== 2) throw Error("Unexpected pin refresh count");
  if (at("#av-visit-perdiguero") !== perdiguero || document.activeElement !== perdiguero ||
      perdiguero.style.visibility !== "visible" || perdiguero.style.getPropertyValue("--pin-x") !== "50px" ||
      perdiguero.matches(".av-identified")) throw Error("Summit lost its projection, focus or visit state");
  for (const id of ["peak", "cordier", "point", "fog"]) {
    const pin = at("#av-visit-" + id);
    if (!pin.matches(".av-landmark.av-identified") || pin.getAttribute("aria-label") !== pin.textContent)
      throw Error("Missing landmark name in fog");
    pin.click();
    if (!at("#av-place").open || !at("#av-place-title").textContent.includes(pin.textContent) ||
        at("#av-place").querySelector(".av-pin-go")) throw Error("Unexpected route through fog");
    at("#av-place .av-pin-close").click();
  }
  at(".av-north").click();
  if (north !== 1) throw Error("Missing north command");
  for (const [id, kit] of [["prairie", "1 longueur ·"], ["ecole", "40 m"], ["eperon", "60 m"], ["orgues", "Glace raide"]]) {
    const route = samples.routes.find(r => r.id === id);
    at("#av-visit-" + id).click();
    const card = at("#av-place");
    if (!card.open || !card.textContent.includes(route.name) || !card.textContent.includes(kit))
      throw Error("Wrong route card for " + id);
    at("#av-place .av-pin-go").click();
  }
  at("#av-visit-rideau-bleu").click();
  if (!at("#av-place").textContent.includes("Glace raide") || at("#av-place").textContent.includes("Corde")) throw Error("Wrong ice kit");
  at("#av-place .av-pin-go").click();
  journal.gps = true;
  at("#av-visit-dalles").click();
  at("#av-place [data-path=bypass]").click();
  if (!at("#av-place").textContent.includes("Détour fermé")) throw Error("Missing bypass refusal");
  delete journal.gps;
  if (!at("#av-place").textContent.includes("Matériel prêt")) throw Error("Missing wall forecast");
  if (!at("#av-place").textContent.includes("Voie fictive") || !at("#av-place").textContent.includes("40 m")) throw Error("Missing route detail");
  at("#av-place .av-pin-go").click();
  if (!at("#av-visit-sacs").textContent.includes("Sacs · Catalogue")) throw Error("Missing cable name");
  at("#av-visit-sacs").click();
  if (!at("#av-place").open || at("#av-place .av-pin-go").textContent !== "Indiquer le cap") throw Error("Missing Sacs approach");
  at("#av-place .av-pin-go").click();
  at("#av-visit-hut").click();
  if (!at("#av-place").open || at("#av-place-title").textContent !== "Hospice") throw Error("Missing visited place");
  at(".av-dial").click();
  if (toggles !== 2 || north !== 1 || at(".av-dial span").textContent !== "Trail") throw Error("Missing trail toggle");
  live.camera = "follow";
  tick(live);
  if (!mapSwitch.hidden) throw Error("Explorer still visible after leaving the map");
  if (at("#av-place").open) throw Error("Place card still open");
  journal.sacs = { active: false, forward: true, section: 1, total: 34 };
  journal.entryEquipped = false;
  tick(live);
  if (!at('#rh-passage #av-goal[data-av="pack"]')) throw Error("Missing kit must point to the bag");
  journal.sacs.closed = true;
  tick(live);
  if (!at("#av-goal").disabled) throw Error("Closed cable must not offer a start");
  delete journal.sacs.closed;
  journal.entryEquipped = true;
  tick(live);
  at("#av-goal").click();
  journal.sacs.active = true;
  journal.sacs.pitch = { length: 10, left: 3.2 };
  tick(live);
  if (!at("#rh-passage").textContent.includes("Ancrage 1 à 4 m") || at("#rh-passage progress").value !== 2)
    throw Error("Missing cable progress");
  if (!at("#av-goal").textContent.includes("Demi-tour")) throw Error("Missing cable turn");
  at("#av-goal").click();
  delete journal.sacs;
  journal.rock = {name:"Les Dalles claires", section:0, total:2, rope:40, action:"rest"};
  tick(live);
  at("#av-goal").click();
  if (at("#av-wall [data-rock=rappel]")) throw Error("Rappel at base");
  at("#av-wall [data-rock=climb]").click();
  journal.rock.section = 1;
  journal.size = 2;
  tick(live);
  at("#av-goal").click();
  let signal;
  window.addEventListener("adventure-party-gesture", e => signal = e.detail.gesture, { once: true });
  at("#av-wall [data-belay]").click();
  if (signal !== "follow" || wallOrders.length !== 1) throw Error("Wrong relay signal");
  delete journal.size;
  journal.rock.closure = "Rafales";
  tick(live);
  at("#av-goal").click();
  if (!at("#av-wall").textContent.includes("Rafales") || at("#av-wall [data-rock=climb]") || !at("#av-wall [data-rock=downclimb]")) throw Error("Unsafe relay choices during storm");
  if (at("#av-wall [data-belay]")) throw Error("Solo belay");
  at("#av-wall [data-rock=rappel]").click();
  delete journal.rock.closure;
  journal.rock.action = "rappel";
  tick(live);
  if (!at("#av-goal").disabled || wallOrders.join() !== "climb,rappel") throw Error("Wrong wall orders");
  journal.rock = {name:"Le Rideau bleu", ice:true, section:0, total:2, action:"rest", closure:"Dégel"};
  tick(live);
  at("#av-goal").click();
  if (!at("#av-wall").textContent.includes("Dégel") || at("#av-wall [data-rock]")) throw Error("Ice entry during thaw");
  at("#av-wall [value=close]").click();
  journal.rock.section = 1;
  tick(live);
  at("#av-goal").click();
  if (at("#av-wall [data-rock=rappel]") || at("#av-wall [data-rock=climb]")) throw Error("Ice retreat bypass");
  at("#av-wall [data-rock=downclimb]").click();
  if (wallOrders.at(-1) !== "downclimb") throw Error("Missing ice retreat");
  delete journal.rock;
  tick(live);
  if (!at("#rh-passage").hidden || !at("#rh-destination #av-goal")) throw Error("Passage did not yield to walking");
  if (cableOrders.join() !== "true,false" || at("#av-goal").dataset.av === "sacs") throw Error("Wrong cable orders");
  controls.insertAdjacentHTML("beforeend", '<button data-av="outings">Journal</button>');
  controls.querySelector("[data-av=outings]").click();
  if (at(".av-climb-log")) throw Error("Unexpected climb history");
  journal.climbRev = 1;
  tick(live);
  const log = at(".av-climb-log");
  tick(live);
  if (journalReads !== 2 || log.querySelector("details") || !log.innerText.includes("00:18") ||
      !log.innerText.includes("Désescalade") || log.scrollWidth > log.clientWidth + 1)
    throw Error("Climbing journal did not refresh once or overflowed");
  const picker = log.querySelector("select");
  picker.focus();
  picker.value = "90";
  picker.dispatchEvent(new Event("change", { bubbles: true }));
  if (picker !== document.activeElement || !log.innerText.includes("00:30") || log.innerText.includes("00:18"))
    throw Error("Wrong climbing entry or lost focus");
  journal.climbRev++;
  tick(live);
  if (document.activeElement !== at(".av-climb-log select") || !at(".av-climb-log").innerText.includes("00:30"))
    throw Error("The new climbing entry reset the selection");
  at('#av-dialog [data-av=close]').click();
  at("#av-quick [data-av=advice]").click();
  for (const reserve of [true, false]) {
    at("[data-av=school-kit]").focus();
    at("[data-av=school-kit]").click();
    if (document.activeElement !== at("[data-av=school-kit]") ||
        schoolKit !== reserve || at(".av-school h4").textContent.includes("Kit réservé") !== reserve)
      throw Error("School loan did not refresh");
  }
  at('#av-dialog [data-av=close]').click();
  at("#av-quick [data-av=shop]").click();
  if (at(".av-school")) throw Error("The loan belongs with the guardian");
  return metrics;
}

async function checkPlayerTabs(page) {
  const viewport = page.viewportSize();
  const tabs = page.locator(".av-roster button");
  await page.addStyleTag({ url: "/fiche.css" });
  await page.evaluate(() => document.fonts.ready);
  for (const [width, height] of [[320, 480], [568, 320], [768, 1024], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    let first;
    for (const id of ["character", "athlete", "pack", "feats"]) {
      await page.locator(`.av-roster [data-id="${id}"]`).tap();
      assert.equal(await page.locator(".av-roster [aria-current]").getAttribute("data-id"), id);
      assert.ok(await page.locator("#viewport, #av-fallback").evaluateAll(canvases =>
        canvases.every(canvas => getComputedStyle(canvas).visibility === "hidden")),
        "Terrain visible behind " + id);
      if (id === "pack") {
        await page.locator('.av-equipment[data-inventory] .av-outfit canvas[data-model="2d"][data-painted]').waitFor();
        assert.equal(await page.locator(".av-material-tabs, .av-storage-tabs").count(), 0);
      }
      const positions = await tabs.evaluateAll(buttons => buttons.map(button => {
        const { x, y, width, height } = button.getBoundingClientRect();
        if (button.scrollWidth > button.clientWidth + 1 || x < 0 || x + width > innerWidth)
          throw Error("Clipped tab: " + button.innerText);
        return [x, y, width, height];
      }));
      first ??= positions;
      assert.deepEqual(positions, first, "Opening " + id + " moved the player tabs");
    }
  }
  await page.setViewportSize(viewport);
  await page.locator('.av-roster [data-id="character"]').tap();
}

async function checkIllustratedGear(page) {
  const count = await page.evaluate(async catalogue => {
    const { paintOutfit } = await import("/runner-portrait.js");
    const { fittingLayers } = await import("/runner-equipment.js");
    const { garmentLayer } = await import("/runner-textiles.js");
    const slots = ["worn","hand","strap","pocket","flaskright","hose"];
    const cases = catalogue.flatMap(row => row.slots.filter(s => slots.includes(s))
      .map(slot => ({...row, slot, qty:1})));
    const canvas = document.createElement("canvas");
    canvas.hidden = true;
    document.body.append(canvas);
    const sample = document.createElement("canvas");
    sample.width = 192;
    sample.height = 384;
    const ctx = sample.getContext("2d",{willReadFrequently:true});
    const fingerprint = async rgba =>
      new Uint32Array(await crypto.subtle.digest("SHA-256", rgba)).join(",");
    // Observe just this test portrait. Inspect the decoded crop it actually
    // used, before the straps and pack can hide a missing or reused textile.
    const body = canvas.getContext("2d", {willReadFrequently:true});
    const draw = body.drawImage.bind(body);
    const crops = new Map();
    body.drawImage = (image, ...rect) => {
      if (image instanceof HTMLImageElement)
        crops.set([new URL(image.src).pathname, ...rect].join(), image);
      draw(image, ...rect);
    };
    const fabric = document.createElement("canvas");
    fabric.width = 512;
    fabric.height = 1536;
    const layer = fabric.getContext("2d", {willReadFrequently:true});
    const garments = new Set(catalogue.filter(i => ["top","middle","jacket","shorts","shoes"].includes(i.kind))
      .map(i => i.id));
    const textiles = new Map();
    const checkGarment = async (item, female, key) => {
      const location = garmentLayer(item.id, female);
      if (!location) throw Error("Missing garment: " + key);
      const {sheet, sx, sy, w, h, x, y} = location;
      const image = crops.get(["/assets/runner-" + sheet + ".webp", sx, sy, w, h, x, y, w, h].join());
      if (!image) throw Error("Garment not drawn: " + key);
      if (![sx,sy,w,h,x,y].every(Number.isInteger) || Math.min(sx,sy,x,y) < 0 ||
          w <= 0 || h <= 0 || sx+w > image.naturalWidth || sy+h > image.naturalHeight ||
          x+w > fabric.width || y+h > fabric.height) throw Error("Clipped garment: " + key);
      layer.clearRect(0,0,w,h);
      layer.drawImage(image,sx,sy,w,h,0,0,w,h);
      const rgba = layer.getImageData(0,0,w,h).data;
      let clear = false, solid = false;
      for (let i=3;i<rgba.length && !(clear && solid);i+=4) {
        clear ||= rgba[i] === 0;
        solid ||= rgba[i] > 127;
      }
      if (!clear || !solid) throw Error("Empty or fully opaque garment crop: " + key);
      // A collar cut applied to the entire jacket can erase both sleeves
      // while leaving a unique, nonempty torso. Sample each wrist or ankle.
      const opaqueAt = (px,py) => rgba[((py-y)*w+px-x)*4+3] > 127;
      const noPair = (x1,x2,py) => !opaqueAt(x1,py) || !opaqueAt(x2,py);
      if (["jacket","middle"].includes(item.kind) && noPair(74,454,705))
        throw Error("Missing cuff: " + key);
      if (item.kind === "shoes" && noPair(144,380,1390))
        throw Error("Exposed ankle: " + key);
      const hash = await fingerprint(rgba);
      if (textiles.has(hash)) throw Error("Shared garment: " + key + " and " + textiles.get(hash));
      textiles.set(hash,key);
    };
    const render = async (female,items) => {
      crops.clear();
      await paintOutfit(canvas, {female}, items);
      // Compare in a constant body frame regardless of margins for poles.
      const w = canvas.width/4;
      ctx.clearRect(0,0,192,384);
      ctx.drawImage(canvas,96-w/2,0,w,384);
      const rgba = ctx.getImageData(0,0,192,384).data;
      for (let y=0;y<384;y++) {
        const offset = y*192*4;
        if (rgba[offset+3] || rgba[offset+767]) throw Error("Clipped layer: " + items.at(-1)?.id);
      }
      // Fingerprint the actual pixels, including alpha, so two references
      // cannot pass by changing only the button label or canvas margins.
      return fingerprint(rgba);
    };
    const seen = new Map();
    for (const female of [false,true]) {
      const pack = cases.filter(row => row.id === "sac-alpinisme-35");
      const plain = await render(female,[]);
      const bag = await render(female,pack);
      for (const item of cases) {
        const kit = item.kind === "bag" ? [] : pack;
        const photo = await render(female, fittingLayers(kit,item));
        const key = [female,item.id,item.slot].join("/");
        if (item.slot === "worn" && garments.has(item.id)) await checkGarment(item, female, key);
        if (photo === (kit.length ? bag : plain)) throw Error("Invisible layer: " + key);
        if (seen.has(photo)) throw Error("Identical layers: " + key + " and " + seen.get(photo));
        seen.set(photo,key);
      }
    }
    canvas.remove();
    if (textiles.size !== 2 * garments.size) throw Error("Incomplete garment coverage");
    return { products:new Set(cases.map(i=>i.id)).size, views:seen.size, garments:textiles.size };
  }, snapshots.shop.shop);
  assert.ok(count.products >= 108 && count.views >= 268 && count.garments >= 52);
  console.log("2D", count);
}

async function checkRunnerChoice(page) {
  for (const female of [false, true]) {
    await page.evaluate(async () => {
      const { createAvatar } = await import("/adventure-avatar.js");
      window.runnerChoice = createAvatar();
    });
    const form = page.locator(".av-create");
    const portrait = form.locator("label").filter({ hasText: female ? "Coureuse" : "Coureur" });
    await portrait.locator("img").evaluate(img => img.decode());
    await portrait.tap();
    assert.ok(await portrait.getByRole("radio").isChecked());
    await form.getByRole("button", { name: "Commencer l’aventure" }).tap();
    const avatar = await page.evaluate(() => window.runnerChoice);
    assert.equal(avatar.female, female);
    assert.equal(avatar.style, 1);
  }
}

async function exerciseProgress(page) {
  await page.evaluate(async rewards => {
    const { adventureDesk } = await import("/adventure.js");
    const journal = { drops: 37, position: [0, 0], lifetime: [0, 0], rev: 0 };
    document.body.insertAdjacentHTML("afterbegin", '<canvas id="viewport"></canvas><canvas id="av-fallback"></canvas>');
    const trek = { name: "Trek", level: 1, grade: "Débutant", xp: 0, start: 0, next: 100,
      techniques: [{ level: 2, xp: 100, name: "Ajuster le laçage", incident: "Ampoule", stop: 20, rest: 30 }] };
    const belt = { id: "ceinture-trail-2", name: "Ceinture", massG: 100 };
    const bag = { id: "salomon-adv-skin-5", kind: "bag", name: "Salomon ADV Skin 5", massG: 200, price: 0,
      requirement: "1 km", available: true, unlocked: true, defaultSlot: "reserve", replace: belt };
    const jacket = { id:"kiprun-run-100-vent-h", kind:"jacket", name:"Veste", slot:"bag", qty:1 };
    window.wearJacket = slot => { jacket.slot = slot; journal.rev++; };
    window.pyren3dCourse = raw => {
      const action = JSON.parse(raw);
      if (action.op === "compare") return JSON.stringify({ before: {}, after: {}, wait: 0 });
      if (action.op === "buy") {
        window.claim = action;
        return "{}";
      }
      const firstKm = journal.lifetime[0] >= 1000;
      const lakes = journal.lifetime[0] >= 1200 ? 2 : firstKm ? 1 : 0;
      return JSON.stringify({
        avatar: { id: "local", name: "Camille", skin: 1, hair: 1, shorts: 1 }, status: journal,
        journey: { drops: journal.drops, disciplines: [trek], skills: [], distanceM: journal.lifetime[0],
          conditioning: [{ name: "Endurance", value: journal.lifetime[0], max: 1800 }],
          badgeGroups: [["Distance cumulée", ["1 km", "3 km"]], ["Découvertes", ["Premier lac"]],
            ["Exploration", ["Miroirs d’altitude"]]],
          stamps: Array.from({ length: lakes }, (_, id) => ({ id, kind: "lac" })),
          passportGoals: { "Miroirs d’altitude": ["lac", lakes, 3] },
          nextBadges: { distance: firstKm ? { title: "3 km", limit: 3000 } : { title: "1 km", limit: 1000 } },
          achievements: firstKm ? ["1 km", "Premier lac"] : [] },
        fatigue: { arms: 0, cardio: 0, legs: 0, mental: 0, thermal: 0 },
        here: firstKm ? { guarded: true } : null,
        pack: { items: [jacket], shop: firstKm ? [bag, ...rewards] : [], plans: [], capacityMl: 2000 },
      });
    };
    const tick = adventureDesk();
    const live = { adventure: true, journal };
    tick(live);
    document.querySelector("#av-quick [data-av=character]").click();
    // Distance can change without a new save revision. Keep sampling until the
    // normal throttled update runs, including on slow CI machines.
    window.advanceWalk = xp => {
      trek.xp = xp;
      if (xp >= 100) Object.assign(trek, { level: 2, start: 100, next: 300 });
      journal.lifetime[0] = xp * 30;
      tick(live);
    };
  }, snapshots.shop.shop.filter(item => item.requirement === "1 km" && item.id !== "salomon-adv-skin-5"));
  await checkPlayerTabs(page);
  const portrait = page.locator(".av-portrait-art");
  await page.locator(".av-portrait-art[data-painted]").waitFor();
  assert.ok(await portrait.isVisible());
  // A change of clothing updates the illustration while the tab stays open.
  // Compare only the chest. Unrelated equipment thumbnails cannot satisfy it.
  const chest = () => portrait.evaluate(canvas =>
    canvas.getContext("2d").getImageData(256,415,1,1).data.slice(0,3).join(","));
  const bare = await chest();
  for (const slot of ["worn","bag"]) {
    await page.evaluate(slot => window.wearJacket(slot), slot);
    await page.waitForFunction(worn => {
      window.advanceWalk(0);
      return !!document.querySelector('.av-wear [data-kind="jacket"]') === worn &&
        !!document.querySelector(".av-portrait-art[data-painted]");
    }, slot === "worn");
    assert.equal((await chest()) === bare, slot === "bag");
  }
  const canvas = await portrait.elementHandle();
  assert.equal(await page.locator(".av-portrait-switch, .av-character canvas[data-model], .av-turn").count(), 0);
  const trek = page.locator(".av-levels button");
  const originalTrek = await trek.elementHandle();
  await trek.focus();
  await page.waitForFunction(() => {
    window.advanceWalk(10);
    return document.querySelector(".av-levels progress")?.value === 10;
  });
  assert.ok(await canvas.evaluate(node => node.isConnected));
  assert.ok(await originalTrek.evaluate(node => node.isConnected && document.activeElement === node));
  await originalTrek.dispose();
  await trek.tap();
  await page.locator('[data-av="skill-pin"]').tap();
  assert.equal(await page.locator(".av-atlas details").count(), 0);
  assert.ok(await page.locator(".atlas-skills > div").isVisible());
  const reading = await page.evaluateHandle(() => {
    const scroll = document.querySelector("#av-dialog .av-scroll");
    const pin = scroll.querySelector("[data-av=skill-pin]");
    pin.focus({ preventScroll: true });
    scroll.scrollTop = scroll.scrollHeight;
    return { top: scroll.scrollTop, pin, map: scroll.querySelector(".atlas-map") };
  });
  assert.ok(await reading.evaluate(r => r.top > 0));
  await page.waitForFunction(() => {
    window.advanceWalk(13);
    return document.querySelector(".atlas-level progress")?.value === 13;
  });
  assert.match(await page.locator(".atlas-skills").innerText(), /13 XP/);
  assert.ok(await page.locator(".atlas-stats > div").isVisible());
  assert.equal(await page.locator(".atlas-stats progress").evaluate(el => el.value), 390);
  assert.ok(await reading.evaluate(r => r.map.isConnected && document.activeElement === r.pin),
    "Live progress must not remount the map or the focused pin button");
  assert.ok(await reading.evaluate(r => document.querySelector("#av-dialog .av-scroll").scrollTop === r.top));
  await reading.dispose();
  await page.locator('.av-roster [data-id="character"]').tap();
  assert.match(await page.locator(".av-profile-goal").innerText(), /Encore 87 XP/);
  await page.locator(".av-profile-goal").tap();
  const pin = page.locator('[data-av="skill-pin"]');
  assert.equal(await pin.getAttribute("aria-pressed"), "true");
  await page.locator('.av-roster [data-id="feats"]').tap();
  await page.waitForFunction(() => {
    window.advanceWalk(20);
    return document.querySelector(".av-showcase progress")?.value === 600;
  });
  assert.match(await page.locator(".av-showcase").innerText(), /Encore 400 m/);
  await page.waitForFunction(() => {
    window.advanceWalk(35);
    return document.querySelector('.av-feat-switch [data-id=done]')?.getAttribute("aria-pressed") === "true";
  });
  await page.locator('.av-feat[data-id="Premier lac"]').tap();
  await page.locator('[data-av="feat-favorite"]').tap();
  await page.locator('.av-roster [data-id="character"]').tap();
  assert.match(await page.locator(".av-profile-feat").innerText(), /Premier lac/);
  await page.locator(".av-profile-feat").tap();
  assert.equal(await page.locator(".av-showcase h3").innerText(), "Premier lac");
  await page.locator('#av-dialog [data-av=back]').tap();
  await page.locator(".av-profile-feat").tap();
  await page.locator('.av-feat-switch [data-id=todo]').tap();
  assert.equal(await page.locator(".av-showcase h3").innerText(), "3 km");
  await page.locator('.av-feat[data-id="Miroirs d’altitude"]').tap();
  assert.match(await page.locator(".av-showcase").innerText(), /1 \/ 3 lacs/);
  const medal = await page.locator('.av-feat[data-id="Miroirs d’altitude"]').elementHandle();
  await medal.focus();
  await page.waitForFunction(() => {
    window.advanceWalk(40);
    return document.querySelector(".av-showcase progress")?.value === 2;
  });
  assert.match(await page.locator(".av-showcase").innerText(), /2 \/ 3 lacs/);
  assert.ok(await medal.evaluate(node => node.isConnected && document.activeElement === node));
  await medal.dispose();
  await page.locator('#av-dialog [data-av=rewards]').tap();
  await page.evaluate(() => {
    const detail = JSON.stringify({ kind: "badge", name: "Premier lac", count: 2, target: 30 });
    window.dispatchEvent(new CustomEvent("adventure-feed", { detail }));
  });
  await page.locator('#av-celebration [data-av="feats"]').tap();
  assert.equal(await page.locator(".av-showcase h3").innerText(), "Premier lac");
  assert.match(await page.locator(".av-proof").innerText(), /Cette sortie/);
  await page.locator('.av-roster [data-id="athlete"]').tap();
  await pin.focus();
  await page.waitForFunction(() => {
    window.advanceWalk(100);
    return document.querySelector(".atlas-node")?.dataset.known === "true";
  });
  assert.ok(await pin.evaluate(node => document.activeElement === node));
  await pin.tap();
  await page.locator('.av-roster [data-id="character"]').tap();
  await page.locator('[data-av="reward-bag"]').tap();
  assert.match(await page.locator(".av-loot small").innerText(), /Sac de 5 L/);
  await page.locator('[data-av=loot-step][data-id=left]').tap();
  assert.ok(await page.locator('.av-loot [data-av="manage"]').isHidden());
  await page.locator('[data-av=loot-step][data-id=right]').tap();
  await page.locator('.av-loot [data-av="manage"]').tap();
  const pay = page.locator('[data-av="pay"]');
  const swap = page.locator(".av-compare input");
  assert.ok(await swap.isChecked());
  assert.match(await pay.innerText(), /équiper le sac/);
  await swap.uncheck();
  assert.equal(await pay.innerText(), "Retirer au coffre");
  await swap.check();
  await pay.tap();
  assert.equal(await page.evaluate(() => window.claim?.replace), "ceinture-trail-2");
  await page.locator("#av-dialog [data-av=close]").tap();
  assert.ok(await page.locator("#viewport").isVisible());
}

// The walk continues while the player reads. Exercise both a change of
// location and the end of a timed action, without navigating to a new page.
async function exerciseReading(pack) {
  const { adventureDesk } = await import("/adventure.js");
  await import("/adventure-avatar.js");
  const journal = { position: [0, 0], lifetime: [0, 0], drops: 37, rev: 0 };
  const state = {
    avatar: { id: "local", name: "Camille" }, status: journal, pack, journey: { drops: 37 },
    recordings: [100, 200].map(at => ({ at, end: "Nuit", meters: 150, up: 14, down: 3, seconds: 62, profile: [] })),
    tracks: [],
    places: ["sommet", "lac"].map(kind => ({ kind, id: kind, name: kind, distance: 80 })),
    climbs: Array.from({ length: 6 }, (_, i) => ({
      route: "Pilier " + i, at: 100 + i, outcome: "ascent", seconds: 200,
      climbM: 30, rappelM: 5, relays: 2, relayS: 10, stoppedS: 5,
    })),
    passages: Array.from({ length: 8 }, (_, i) => ({
      summit: "Pic " + i, name: "Voie normale", level: "Facile", minimum: 1, distanceM: 1600, slope: 24,
    })),
  };
  let transfers = 0;
  window.pyren3dCourse = raw => {
    if (JSON.parse(raw).op === "move") {
      transfers++;
      return "{}";
    }
    return JSON.stringify(state);
  };
  const tick = adventureDesk();
  const live = { adventure: true, journal };
  const at = selector => document.querySelector(selector);
  tick(live);
  const controls = at("#av-quick");
  const scroll = at("#av-dialog .av-scroll");
  function open(view) {
    controls.insertAdjacentHTML("beforeend", '<button data-av="' + view + '"></button>');
    controls.lastChild.click();
  }
  function check(view, panel, focused, change) {
    focused.focus({ preventScroll: true });
    panel.scrollTop = Math.min(120, panel.scrollHeight - panel.clientHeight);
    const top = panel.scrollTop;
    if (!top) throw Error(view + " needs a scrollable fixture");
    change();
    tick(live);
    if (!panel.isConnected || panel.scrollTop !== top || document.activeElement !== focused)
      throw Error(view + " lost the reading position or focus");
  }
  // A single guide topic can fit on a tall screen. Exercise a short reading
  // area in each view so a lost scroll position cannot go unnoticed.
  scroll.style.maxHeight = "220px";
  state.journey.stamps = [];
  state.journey.rewards = { tiers: [] };
  for (const view of ["guide", "passport", "outings", "passages"]) {
    journal.at = state.here = null;
    open(view);
    const picker = scroll.querySelector("select[data-reader], .av-family");
    if (picker) {
      picker.selectedIndex = picker.options.length - 1;
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    }
    const selected = picker?.value;
    const target = picker || scroll.querySelector(".av-passages button") || scroll.querySelector("[data-av=pack]");
    check(view, scroll, target, () => {
      journal.at = "La Rencluse";
      state.here = { name: journal.at, guarded: true };
    });
    if (picker && picker.value !== selected) throw Error(view + " lost the selected page");
    if (view === "passport" && scroll.querySelector("[data-family]:not([hidden])")?.dataset.family !== "lac")
      throw Error("The passport must keep the selected category");
    if (view === "outings") {
      check(view, scroll, picker, () => {
        journal.climbRev = 1;
        state.climbs.unshift({ ...state.climbs[0], at: 200, route: "Nouveau passage" });
      });
      if (picker.value !== selected || !picker.textContent.includes("Nouveau passage"))
        throw Error("The new climb should leave the previous one selected");
      check(view, scroll, picker, () => {
        journal.climbRev++;
        state.climbs.pop();
        state.climbs.unshift({ ...state.climbs[0], at: 201, route: "Dernier passage" });
      });
      if (picker.selectedIndex !== 0 || !picker.nextElementSibling.textContent.includes("Dernier passage") ||
          at(".av-climb-log .av-reader > section").hidden)
        throw Error("After the selected climb expires the reader must show the most recent climb");
      const entry = at('.av-entries [data-id="1"]');
      entry.click();
      check(view, scroll, entry, () => {
        journal.climbRev++;
        state.recordings.push({ ...state.recordings[0], at: 300 });
      });
      if (entry.dataset.id !== "2" || entry.getAttribute("aria-pressed") !== "true")
        throw Error("The selected report must follow its outing when a new one arrives");
    }
    at("#av-dialog [data-av=close]").click();
  }
  scroll.style.removeProperty("max-height");
  open("pack");
  const lamp = at('.av-list [data-av=pick][data-kind=lamp]');
  if (!lamp?.textContent.includes("Éteinte · 100 %")) throw Error("Missing worn headlamp");
  const handErrors = pack.handErrors;
  pack.handErrors = { ...handErrors, light: "Libère une main." };
  journal.lamp = pack.light = 2;
  journal.lampPct = pack.items.find(i => i.id === lamp.dataset.id).chargePct = 98;
  tick(live);
  if (!lamp.isConnected || !lamp.textContent.includes("Standard · 98 %"))
    throw Error("Headlamp status should update in place");
  lamp.click();
  if (!at('.av-detail [data-av=light][data-mode="2"][aria-pressed=true]:disabled') || !at(".av-detail").textContent.includes("98 %"))
    throw Error("Headlamp sheet should open with the latest readings");
  const locked = at('.av-detail [data-av=light]:disabled').closest(".av-unavailable");
  locked.focus();
  const hint = locked.querySelector('[role=tooltip]');
  if (!hint?.offsetWidth || !hint.textContent.includes("Libère une main."))
    throw Error("Focusing unavailable headlamp controls should explain how to free a hand");
  locked.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  if (hint.offsetWidth || !at("#av-dialog").open) throw Error("Escape should dismiss only the tooltip");
  pack.handErrors = handErrors;
  journal.lamp = pack.light = 0;
  journal.lampPct = pack.items.find(i => i.id === lamp.dataset.id).chargePct = 0;
  tick(live);
  if (document.querySelectorAll('.av-detail [data-av=light]:disabled').length !== 3 ||
      !at('.av-detail [data-av=light][data-mode="0"][aria-pressed=true]:enabled') ||
      !at(".av-detail").textContent.includes("Remplace la batterie."))
    throw Error("A depleted headlamp must stop offering lit modes while the sheet stays open");
  at("#av-dialog [data-av=close]").click();
  journal.busy = pack.busyS = 4;
  open("pack");
  at('.av-outfit [data-av=focus-gear][data-id="ceinture-trail-2"]').click();
  const panel = [at(".av-storage-content"), at(".av-zones")].find(el => el.scrollHeight > el.clientHeight);
  check("storage", panel, at(".av-store [data-av=stow]"), () => { journal.busy = pack.busyS = 0; });
  if (at("[data-gear-time]") || !at('.av-zones [aria-disabled="false"]'))
    throw Error("Storage should unlock after the action");
  check("storage", panel, at(".av-store [data-av=stow]"), () => { journal.cold = { label: "Froid" }; });
  at('.av-zones [aria-disabled="false"]').click();
  at(".av-storage [data-transfer]").click();
  if (transfers !== 1) throw Error("Only the latest storage view may submit a transfer");
}

// Use the starter kit from adventure_mobile. Keep input and redraws outside the
// timings above. The native touch sequence also exercises pointer capture.
async function exerciseStorageDrag(page, engine) {
  const bar = "clif-bar-chocolate-chip";
  const openPack = data => page.evaluate(async ({ pack, here, after, autonomy, lesson }) => {
    const { adventureDesk } = await import("/adventure.js");
    window.storageMoves = [];
    window.pyren3dCourse = raw => {
      const request = JSON.parse(raw);
      if (request.op === "verification") return JSON.stringify({ avatar: "first" });
      if (request.op === "eat") {
        window.storageMoves.push(request);
        return "{}";
      }
      if (request.op === "move") {
        window.storageMoves.push(request);
        if (after) {
          pack = after;
          return JSON.stringify({ access: true });
        }
        pack.items.find(i => i.id === request.id).slot = request.slot;
        return "{}";
      }
      return JSON.stringify({
        avatar: { skin: 0, hair: 0, shorts: 0 }, status: {}, journey: { drops: 300 },
        here, pack, autonomy,
      });
    };
    const tick = adventureDesk();
    const controls = document.querySelector("#av-quick");
    controls.insertAdjacentHTML("beforeend", '<button data-av="pack">Équipement</button>');
    controls.querySelector("[data-av=pack]").click();
    if (lesson) {
      document.body.dataset.account = "starter";
      localStorage.setItem('herisson.guide.v2.["starter","first"]',
        JSON.stringify({ mode: "playing", step: 5, tips: true, seen: [] }));
      tick({ adventure: true, journal: { position: [0, 0], lifetime: [0, 0], drops: 300 } });
    }
  }, data);
  const starter = {
    pack: snapshots.pack, here: { guarded: true, name: "Hospice de France" },
    autonomy: { shelters: [], cooking: {}, capacityMl: 500, supplies: { waterMl: 500, carbsG: 45, deficitMl: 13 } },
  };
  const equipment = page.locator(".av-equipment[data-inventory]");
  const flaskId = "salomon-soft-flask-500-42";
  const carried = id => equipment.locator(`.av-list [data-av=stow][data-id="${id}"]`);
  // Locator.tap() would scroll even clipped ancestors. Tap the actual screen
  // position and check both edges of the 44 px touch target before the tap.
  async function tapFlask() {
    const target = carried(flaskId);
    await page.waitForFunction(el => {
      const r = el.getBoundingClientRect();
      return [-21, 21].every(dy => el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2 + dy)));
    }, await target.elementHandle());
    const box = await target.boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await equipment.locator(".av-arrange [data-av=pick][data-tutorial-bottle]").waitFor();
  }
  const originalSize = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await openPack(starter);
  const search = equipment.locator("[data-field=query]");
  await search.fill("flasque");
  await search.fill("");
  await carried(flaskId).evaluate(el => el.scrollIntoView({ block: "start" }));
  await tapFlask();
  for (const [width, height] of [[360, 580], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await page.reload();
    await openPack({ ...starter, lesson: true });
    await page.locator("#av-tutorial", { hasText: "Sélectionne ta flasque" }).waitFor();
    await tapFlask();
  }
  await page.setViewportSize(originalSize);
  await page.reload();
  await openPack(starter);
  const doll = equipment.locator(".av-doll.av-outfit");
  const model = doll.locator('canvas[data-model="2d"][data-painted]');
  async function checkOutfit() {
    await model.waitFor();
    assert.equal(await doll.locator('[data-av="outfit-view"], [data-model="3d"], [data-angle]').count(), 0);
    assert.ok(await model.evaluate(canvas => {
      const area = canvas.parentElement.getBoundingClientRect();
      const bounds = canvas.getBoundingClientRect();
      const style = getComputedStyle(canvas);
      const top = bounds.top + parseFloat(style.paddingTop) - area.top;
      const bottom = area.bottom - bounds.bottom + parseFloat(style.paddingBottom);
      return style.objectFit === "contain" && top >= 0 && bottom >= 0
        && Math.abs(top - bottom) < 1 && top + bottom <= area.height * .05;
    }), "The full 2D outfit should be centered and use at least 95% of the panel height");
  }
  await checkOutfit();
  const provisions = equipment.locator(".av-provisions");
  assert.match(await provisions.innerText(), /Glucides\s+45 g/);
  assert.doesNotMatch(await provisions.innerText(), /Déficit|13 ml/);
  const separators = await provisions.evaluate(block => {
    const tools = block.nextElementSibling;
    return [getComputedStyle(block).borderBottomWidth, getComputedStyle(tools).borderTopWidth];
  });
  assert.deepEqual(separators, ["0px", "1px"]);
  const chest = canvas => canvas.evaluate(node =>
    node.getContext("2d").getImageData(256,415,1,1).data.join(","));
  const jacketColour = await chest(model);
  await doll.locator('[data-kind=top]').tap();
  await page.locator('.av-stage [data-av=try]').tap();
  const fitting = page.locator('.av-stage canvas[data-model="2d"][data-painted]');
  await fitting.waitFor();
  assert.notEqual(await chest(fitting), jacketColour);
  await page.getByRole("button", { name: "Agrandir l’essayage" }).tap();
  assert.ok(await fitting.evaluate(node => {
    const bounds = node.getBoundingClientRect();
    const area = node.closest(".av-info").getBoundingClientRect();
    return bounds.top >= area.top && bounds.bottom <= area.bottom;
  }), "The full outfit should remain visible after zoom");
  await page.locator('.av-stage [data-av=try]').tap();
  await page.getByRole("button", { name: "Réduire l’image" }).tap();
  await page.locator('.av-stage canvas[data-studio=ready]').waitFor();
  await page.locator('#av-dialog [data-av=back]').tap();
  await checkOutfit();
  assert.equal(await chest(model), jacketColour);
  await equipment.locator('.av-outfit [data-av=focus-gear][data-id="ceinture-trail-2"]').tap();
  const source = page.locator(`.av-storage [data-av=stow][data-id="${bar}"]`);
  const flaskTile = page.locator(`.av-storage [data-av=stow][data-id="${flaskId}"]`);
  const art = source.locator('.av-art[data-studio="ready"]');
  const pocket = ".av-storage-slots button[data-zone=pocket]";
  const jacket = ".av-drop-tray [data-target=jacket]";
  const tag = page.locator(".av-drag-tag");
  await page.locator('.av-storage-view > canvas[data-studio="ready"]').waitFor();
  await art.waitFor();
  const session = engine === chromium ? await page.context().newCDPSession(page) : null;
  const touch = (type, ...touchPoints) => session.send("Input.dispatchTouchEvent", { type, touchPoints });
  const center = async locator => {
    const box = await locator.boundingBox();
    assert.ok(box, "Missing drag handle or drop target");
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
  };
  const move = point => session ? touch("touchMove", point) : page.mouse.move(point.x, point.y);
  const release = () => session ? touch("touchEnd") : page.mouse.up();
  async function start(handle = art) {
    const point = await center(handle);
    if (session) await touch("touchStart", point);
    else {
      await move(point);
      await page.mouse.down();
    }
    // A small tremor must not open the tray or steal a normal tap.
    await move({ ...point, x: point.x + 3 });
    assert.equal(await tag.count(), 0);
    return point;
  }
  async function drag() {
    const point = await start();
    await move({ ...point, x: point.x + 28 });
    await page.locator(".av-storage[data-dragging]").waitFor();
    await page.locator(pocket + "[data-drop=blocked]").waitFor();
    await page.locator(jacket + "[data-drop=ready]").waitFor();
    await tag.locator("canvas").waitFor();
    await page.waitForFunction(() => {
      const canvas = document.querySelector(".av-drag-tag canvas");
      const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
      return pixels.some((value, i) => i % 4 === 3 && value > 0);
    });
  }
  async function checkEnd(expected) {
    await tag.waitFor({ state: "detached" });
    assert.equal(await page.locator("#av-dialog :is([data-dragging], [data-drop], .av-drop-tray)").count(), 0);
    assert.deepEqual(await page.evaluate(() => window.storageMoves), expected);
  }
  try {
    await flaskTile.tap();
    assert.equal(await source.getAttribute("aria-pressed"), "false");
    await start();
    await release();
    await page.locator(`[data-av=stow][data-id="${bar}"][aria-pressed=true]`).waitFor();
    await checkEnd([]);

    // Pick up the contents of a pocket even when the previous selection was
    // incompatible with it. Both representations must agree after cancel.
    const pocketArt = page.locator(pocket + ' canvas[data-studio=ready]');
    await pocketArt.waitFor();
    if (session) {
      // A vertical swipe on the label scrolls the panel without lifting the flask.
      await page.locator(".av-storage-content").evaluate(panel => {
        panel.addEventListener("scrollend", () => { window.storageScrolled = panel.scrollTop > 0; }, { once: true });
      });
      const label = await start(page.locator(pocket + " span"));
      await move({ ...label, y: label.y - 36 });
      assert.equal(await tag.count(), 0);
      await release();
      await checkEnd([]);
      // Raw touch coordinates must be measured after the native swipe settles.
      await page.waitForFunction(() => window.storageScrolled);
      await pocketArt.scrollIntoViewIfNeeded();
    }
    const flask = await start(pocketArt);
    await move({ ...flask, x: flask.x - 30 });
    await page.locator('.av-drop-tray [data-target=left]').waitFor();
    await move(await center(page.locator('.av-drop-tray [data-target=left]')));
    await page.locator('.av-drop-tray [data-target=left][data-drop=over]').waitFor();
    await move(flask);
    await release();
    await checkEnd([]);
    assert.equal(await source.getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator(pocket).getAttribute("aria-disabled"), "true");

    await drag();
    await move(await center(page.locator(pocket)));
    await page.locator(pocket + "[data-drop=denied]").waitFor();
    assert.equal(await page.locator('.av-zones [data-zone=pocket]').getAttribute("data-drop"), "denied");
    assert.match(await tag.innerText(), /flasque/i);
    await release();
    await checkEnd([]);

    const viewport = page.viewportSize();
    async function resizeForDrag(size) {
      await page.setViewportSize(size);
      // Raw pointer coordinates bypass Playwright's layout and hit checks.
      // Wait until the resized tile can receive the gesture without tapping it.
      await art.tap({ trial: true });
    }
    await resizeForDrag({ width: 320, height: 568 });
    const origin = await start();
    await move({...origin, y:origin.y-31});
    await tag.waitFor();
    assert.equal(await page.locator('[data-drop=over]').count(), 0, "Shortcut under pickup point");
    await release();
    await checkEnd([]);
    await resizeForDrag(viewport);

    await drag();
    await move(await center(page.locator(jacket)));
    await page.locator(jacket + "[data-drop=over]").waitFor();
    if (session) await touch("touchCancel");
    else {
      await page.keyboard.press("Escape");
      await release();
    }
    await checkEnd([]);

    await drag();
    await move(await center(page.locator(pocket)));
    await page.locator(pocket + "[data-drop=denied]").waitFor();
    await move(await center(page.locator(jacket)));
    await page.locator(jacket + "[data-drop=over]").waitFor();
    assert.equal(await page.locator(pocket).getAttribute("data-drop"), "blocked");
    assert.match(await tag.innerText(), /poitrine|veste/i);
    await release();
    await checkEnd([{ action: "adventure", op: "move", id: bar, slot: "jacket" }]);
    assert.match(await source.getAttribute("aria-label"), /Poitrine/);
    assert.match(await page.locator("#av-dialog .av-notice").innerText(), /Poitrine/);
    assert.ok(await source.evaluate(node => document.activeElement === node));

    // Chromium can suppress the click immediately after a synthetic touch
    // drag. Start the tap and keyboard scenario with a fresh inventory.
    await page.reload();
    await openPack(starter);
    await equipment.locator('.av-outfit [data-av=focus-gear][data-kind=shorts]').tap();
    await page.locator('.av-storage-view > canvas[data-studio="ready"]').waitFor();
    const row = page.locator('.av-zones [data-zone=shortleft]');
    const slot = page.locator('.av-storage-slots [data-zone=shortleft]');
    const confirmMove = page.locator('.av-storage [data-transfer]');
    await flaskTile.tap();
    assert.equal(await row.getAttribute("aria-disabled"), "true");
    assert.equal(await slot.getAttribute("aria-disabled"), "true");
    assert.doesNotMatch(await row.innerText(), /En marche/);
    await source.tap();
    assert.equal(await source.getAttribute("aria-pressed"), "true");
    assert.ok(await confirmMove.isDisabled());
    await row.tap();
    assert.equal(await slot.getAttribute("aria-pressed"), "true");
    await page.locator('.av-zones [data-zone=shortright]').tap();
    assert.equal(await slot.getAttribute("aria-pressed"), "false");
    if (session) await slot.tap();
    else await slot.press("Enter");
    assert.equal(await row.getAttribute("aria-pressed"), "true");
    await checkEnd([]);
    await confirmMove.tap();
    await checkEnd([{ action: "adventure", op: "move", id: bar, slot: "shortleft" }]);
    assert.match(await source.getAttribute("aria-label"), /Short gauche/);
    assert.ok(await source.evaluate(node => document.activeElement === node));
    assert.equal(await row.getAttribute("data-current"), "");
    assert.equal(await slot.getAttribute("aria-pressed"), "false");
    assert.ok(await confirmMove.isDisabled());
    await page.keyboard.press("Escape");
    await equipment.waitFor();
    assert.ok(await equipment.locator('[data-kind=shorts][data-av=focus-gear]').evaluate(el => el === document.activeElement));

    // The full outfit allows the same move without opening the garment.
    // Switching the intended pocket must never commit a move by itself.
    await page.reload();
    const powder = { id: "decathlon-iso-plus-orange", kind: "food", name: "ISO+ orange", qty: 1, slot: "bag" };
    const mixed = { ...starter.pack.items.find(i => i.id === flaskId), id: "flasque-citron",
      slot: "bag", drinkName: "Citron", drinkCarbsG: 30 };
    await openPack({ ...starter, pack: { ...starter.pack, items: [...starter.pack.items, powder, mixed] } });
    for (const section of ["reserve", "shop"]) {
      await equipment.locator(`[data-av=section][data-id="${section}"]`).tap();
      await page.locator(`.av-workbench[data-${section === "reserve" ? "chest" : "shop"}]`).waitFor();
      await page.keyboard.press("Escape");
      await equipment.waitFor();
    }
    await carried(flaskId).tap();
    await equipment.locator(".av-arrange [data-av=pick][data-tutorial-bottle]").tap();
    await page.locator(".av-detail [data-av=drink]").waitFor();
    await page.locator("#av-dialog [data-av=back]").tap();
    await carried(bar).tap();
    const pocketRow = equipment.locator(".av-list [data-zone=shortleft]");
    const destination = equipment.locator(".av-arrange [data-zone=shortleft]");
    const transfer = equipment.locator("[data-transfer]");
    assert.equal(await transfer.count(), 0);
    await destination.tap();
    assert.equal(await pocketRow.getAttribute("data-targeted"), "");
    await equipment.locator(".av-arrange [data-zone=shortright]").tap();
    assert.equal(await pocketRow.getAttribute("data-targeted"), null);
    if (session) await pocketRow.tap();
    else await pocketRow.press("Enter");
    assert.equal(await destination.getAttribute("aria-pressed"), "true");
    await checkEnd([]);
    await transfer.tap();
    const moved = { action: "adventure", op: "move", id: bar, slot: "shortleft" };
    await checkEnd([moved]);
    assert.match(await carried(bar).getAttribute("aria-label"), /Short gauche/);
    assert.ok(await carried(bar).evaluate(node => document.activeElement === node));

    // Choosing a flask after a powder should offer mixing, not relocation.
    await carried(powder.id).tap();
    await carried(flaskId).tap();
    assert.match(await transfer.innerText(), /Ajouter/);
    await carried(mixed.id).tap();
    assert.equal(await transfer.count(), 0);
    assert.equal(await carried(flaskId).getAttribute("data-targeted"), null);
    await carried(flaskId).tap();
    await checkEnd([moved]);
    await transfer.tap();
    await checkEnd([moved, { action: "adventure", op: "eat", id: powder.id, bottle: flaskId }]);

    // A saved kit shares the inventory list on wide screens. Filtering must
    // keep the kit open and a tablet must target the chosen bottle.
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.reload();
    const kitItems = starter.pack.items.map(i => {
      if (i.id === flaskId) return { ...i, waterMl: 0 };
      if (i.id === bar) return { ...i, reserve: 2 };
      return i;
    });
    const plan = { name: "Sortie", missing: [], items: Object.fromEntries(
      kitItems.filter(i => i.qty).map(i => [i.id, [i.slot, i.qty]])),
      massG: starter.pack.massG, capacityMl: starter.pack.capacityMl, usedMl: starter.pack.usedMl };
    await openPack({ ...starter, pack: { ...starter.pack, items: kitItems, plans: [plan], tablets: 1 } });
    await equipment.locator('[data-av=kits]').tap();
    const kit = page.locator(".av-workbench:has(.av-kits)");
    const query = kit.locator("[data-field=query]");
    await query.fill("clif");
    assert.equal(await kit.locator(".av-list [data-av=pick]").count(), 1);
    await query.fill("");
    await kit.locator("[data-field=category]").selectOption("water");
    await kit.locator("[data-av=tablet-pick]").tap();
    const bottle = kit.locator(`.av-list [data-id="${flaskId}"]`);
    assert.equal(await bottle.getAttribute("data-drop"), "ready");
    await bottle.tap();
    await checkEnd([{ action: "adventure", op: "eat", id: "pastille-eau", bottle: flaskId }]);

    // Keep quantities, locations and bulk actions reachable on short screens.
    await kit.locator("[data-av=kit-new]").tap();
    const editor = page.locator(".av-kit-editor");
    const draft = editor.getByLabel("Nom du kit");
    assert.ok(!await draft.evaluate(node => node === document.activeElement));
    const quantity = editor.locator(`[data-kit-id="${bar}"] input[type=number]`);
    await quantity.fill("3");
    assert.equal(await editor.locator("output").innerText(), "8 / 8");
    for (const [width, height] of [[320, 480], [568, 320]]) {
      await page.setViewportSize({ width, height });
      assert.ok(await editor.evaluate(node => [node, node.querySelector(".av-info")].every(
        el => el.scrollWidth <= el.clientWidth)), "Kit controls overflow");
    }
    await page.setViewportSize(viewport);
    await draft.fill("Sortie légère");
    await editor.locator("[data-av=kit-base]").tap();
    assert.equal(await draft.inputValue(), "Sortie légère");
    assert.equal(await editor.locator("output").innerText(), "0 / 8");
    assert.ok(await quantity.isHidden());
    const choice = editor.locator(`[data-kit-id="${flaskId}"]`);
    await choice.locator("label").tap();
    assert.equal(await editor.locator("output").innerText(), "1 / 8");
    assert.ok(await choice.locator("small").isHidden());
    const kitSlot = choice.locator("select");
    const original = await kitSlot.inputValue();
    await kitSlot.selectOption("hand");
    assert.ok(await choice.locator("small").isVisible());
    await kitSlot.selectOption(original);
    assert.ok(await choice.locator("small").isHidden());
    await editor.locator("[data-av=kit-cancel]").tap();
    await kit.locator("[data-av=kit-close]").tap();
    await equipment.waitFor();

    // On a bottle-to-powder drop the ingredient wins over its storage slot.
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.reload();
    await openPack({ ...starter, pack: { ...starter.pack, items: [...starter.pack.items, powder] } });
    const flaskPoint = await start(carried(flaskId).locator(".av-art"));
    await move({ ...flaskPoint, x: flaskPoint.x + 30 });
    await tag.waitFor();
    await move(await center(carried(powder.id)));
    await equipment.locator(`[data-av=stow][data-id="${powder.id}"][data-drop=over]`).waitFor();
    assert.match(await tag.innerText(), /Mélanger/);
    await release();
    await checkEnd([{ action: "adventure", op: "eat", id: powder.id, bottle: flaskId }]);

    await page.setViewportSize(viewport);
    // Outside, take one pouch from a stack using the hand itself on desktop
    // or the corresponding shortcut on a phone. Reopen after timed retrieval.
    await page.reload();
    if (!session) await page.setViewportSize({ width: 1440, height: 1000 });
    await openPack(snapshots.stackedFood);
    await model.waitFor();
    const { take } = snapshots.stackedFood;
    const stack = equipment.locator(`.av-list [data-av=stow][data-id="${take.id}"][data-from=bag]`);
    const right = equipment.locator(".av-hands [data-zone=right]");
    assert.equal(await stack.locator("b").innerText(), "×3");
    assert.equal(await equipment.locator(".av-hands button:not([data-id])").count(), 2);
    const handle = stack.locator(".av-art");
    await handle.scrollIntoViewIfNeeded();
    const point = await start(handle);
    await move({ ...point, x: point.x + 30 });
    await tag.waitFor();
    assert.equal(await right.getAttribute("data-drop"), "ready");
    const target = session ? page.locator(".av-drop-tray [data-target=right]") : right;
    await move(await center(target));
    await equipment.locator(".av-hands [data-zone=right][data-drop=over]").waitFor();
    assert.match(await tag.innerText(), /12 s/);
    await release();
    await checkEnd([{ action: "adventure", ...take }]);
    await page.evaluate(() => document.querySelector("#av-quick [data-av=pack]").click());
    assert.equal(await right.getAttribute("data-id"), take.id);
    assert.equal(await equipment.locator(".av-hands button:not([data-id])").count(), 1);
    assert.equal(await stack.locator("b").innerText(), "×2");
    await stack.tap();
    await equipment.locator(".av-arrange [data-av=pick]").tap();
    const waist = equipment.locator(".av-detail [data-slot=waist]");
    assert.match(await waist.innerText(), /12 s/);
    await waist.tap();
    await checkEnd([{ action: "adventure", ...take },
      { action: "adventure", op: "move", id: take.id, fromSlot: "bag", slot: "waist" }]);
    await page.setViewportSize(viewport);
  } finally {
    await session?.detach();
  }
}

// Test the opt-in recorder separately from the benchmark so its DOM writes
// and synthetic frame counter never enter the performance measurements.
async function exerciseRecorder() {
  const { installMeasures } = await import("/adventure-measures.js");
  const canvas = document.createElement("canvas");
  canvas.id = "viewport";
  canvas.dataset.backend = "webgpu";
  document.body.append(canvas);
  const memory = new WebAssembly.Memory({ initial: 1 });
  let frames = 0, enabled;
  Object.defineProperty(navigator, "getBattery", { value: undefined });
  installMeasures(on => { enabled = on; return frames; }, memory);
  const button = document.getElementById("av-measure");
  button.click();
  await Promise.resolve();
  if (!enabled) throw Error("Counter not enabled");
  memory.grow(1);
  frames = 40;
  canvas.width = 585;
  delete document.body.dataset.adventure;
  await Promise.resolve();
  if (enabled) throw Error("Counter still running outside adventure");
  button.click();
  const link = document.querySelector('[download="aventure-mesures.json"]');
  const [from, to] = link.closest("dialog").querySelectorAll("input");
  from.value = "79";
  to.value = "76";
}

// Use Rust responses, not a second implementation of pitch decisions.
async function exerciseClimbing(page) {
  await page.evaluate(async ({ inventory, initial, up, down }) => {
    const { adventureDesk } = await import("/adventure.js");
    window.pyren3dCourse = raw => {
      const { op, id, clock, choice } = JSON.parse(raw);
      if (op === "climb-trial") {
        if (id === "viaFerrata") return JSON.stringify(initial);
        if (id === "choose" && choice === "climb" && clock === initial.decision.clock) return JSON.stringify(up);
        if (id === "choose" && choice === "downclimb" && clock === up.decision.clock) return JSON.stringify(down);
        if (id === "close") return '{"left":true}';
        throw Error(raw);
      }
      return JSON.stringify({ avatar: { skin: 0, hair: 0, shorts: 0 }, status: {}, journey: { drops: 300 }, pack: inventory });
    };
    adventureDesk();
    const controls = document.querySelector("#av-quick");
    controls.insertAdjacentHTML("beforeend", '<button data-av="pack">Sac</button>');
    controls.querySelector("[data-av=pack]").click();
  }, snapshots.climbing);
  await page.locator('#av-dialog button[data-id="casque-escalade"]').tap();
  assert.ok(await page.locator("[data-trial-start]").isVisible());
  await page.locator('[data-av="climb-trial"][data-id="viaFerrata"]').tap();
  const panel = page.locator("[data-trial-result]");
  await panel.getByText("Pied de voie").waitFor();
  await panel.getByRole("button", { name: "Grimper" }).tap();
  await panel.getByText("En paroi").waitFor();
  assert.equal(await panel.locator('[data-id="rest"]').count(), 0);
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await page.setViewportSize({ width: 1100, height: 850 });
  await panel.getByRole("button", { name: "Désescalader" }).tap();
  await panel.getByText("02:00").waitFor();
  await panel.getByRole("button", { name: "Fermer l’essai" }).tap();
  await page.locator("[data-trial-start]").waitFor();
}

// Isolate the private party transport. The real RPC is covered by the SQL suite.
async function exerciseBelay(page) {
  await page.route("**/adventure-party.js", route => route.fulfill({
    contentType: "text/javascript",
    body: `
      export function installParty() { window.partyReady = true; }
      export function updateParty() {}
      export function sharedObjective() {}
      export function abandonWarning() {}
      export function relayPartners() {
        return [{id:"partner",name:"Camille",active:window.assuring === "partner"}];
      }
      export function assure(id, relay) {
        if (id && relay !== window.expectedRelay) throw Error("Wrong relay");
        window.assuring = id;
      }`,
  }));
  await page.reload();
  await page.evaluate(async () => {
    window.pyren3dCourse = () => "{}";
    const { adventureDesk } = await import("/adventure.js");
    const tick = adventureDesk();
    const rock = { name:"Les Dalles claires", action:"rest", section:1, total:2, rope:40, relay:"dalles:1" };
    const journal = { position:[0,0], heading:0, drops:300, size:2, rock };
    window.refreshWall = (change = {}) => {
      Object.assign(rock, change);
      tick({ adventure:true, journal });
    };
    window.refreshWall();
  });
  await page.waitForFunction(() => window.partyReady);
  for (const width of [page.viewportSize().width, 1100]) {
    await page.setViewportSize({width, height:800});
    for (const [section, label] of [[0,"Pied"], [1,"Relais 1"], [2,"Sommet"]]) {
      await page.evaluate(section => {
        window.expectedRelay = "dalles:" + section;
        window.refreshWall({section, relay:window.expectedRelay});
      }, section);
      await page.locator("#av-goal").tap();
      if (section < 2) {
        const confirmation = page.locator("[data-ascent-belay]");
        await page.evaluate(() => window.refreshWall({belayedAscent:true}));
        assert.ok(await confirmation.isVisible());
        await page.evaluate(() => window.refreshWall({belayedAscent:false}));
        assert.ok(await confirmation.isHidden());
      }
      await page.getByRole("button", {name:"Assurer Camille"}).tap();
      await page.evaluate(() => window.refreshWall());
      assert.ok((await page.locator("#av-goal").textContent()).includes(label + " · Assurage en cours"));
      await page.locator("#av-goal").tap();
      await page.getByRole("button", {name:"Arrêter d’assurer"}).tap();
      assert.equal(await page.evaluate(() => window.assuring), "");
    }
  }
  await page.evaluate(() => window.refreshWall({action:"climb", relay:null, belayed:true}));
  assert.match(await page.locator("#av-goal").textContent(), /Assuré/);
  await page.evaluate(() => window.refreshWall({belayed:false}));
  assert.doesNotMatch(await page.locator("#av-goal").textContent(), /Assuré/);
}

async function checkItinerary(page) {
  await page.evaluate(async () => {
    const { adventureDesk } = await import("/adventure.js");
    const places = ["La Rencluse", "Vénasque", "Hospice de France"].map((name, i) =>
      ({ id: String(i + 1), name, kind: "refuge", guarded: true }));
    window.pyren3dCourse = raw => {
      const request = JSON.parse(raw);
      if (request.op === "plan-save") window.savedStages = request.stages;
      if (request.op === "itinerary") return JSON.stringify({ stages: places.map(({ name }, i) => ({
        name, metres: 1500, up: 100, seconds: 900, access: {},
        supplies: { needMl: 400, needG: 12, missingMl: i === 1 ? 100 : 0, leftMl: 0, leftG: 40, fills: [], skipped: [] },
      })) });
      return JSON.stringify({
        autonomy: { shelters: ["tarp"], duvet: true, pad: true, supplies: {}, cooking: {} },
        status: { drops: 120 }, journey: { drops: 120, pin: "1" }, here: { guarded: true },
        stages: { places, limit: 7, saved: { plan: { ids: [], completed: 0 } }, rates: { sleep: 50, "half-board": 100 } },
      });
    };
    adventureDesk();
    const controls = document.querySelector("#av-quick");
    controls.insertAdjacentHTML("beforeend", '<button data-av="autonomy">Mon itinéraire</button>');
    controls.querySelector("[data-av=autonomy]").click();
  });
  const night = index => page.locator(`[data-overnight="${index}"]`);
  const add = page.locator('[data-av="stage-add"]');
  await add.tap();
  await page.locator('[data-stage="1"]').selectOption("2");
  await add.tap();
  await page.locator('[data-stage="2"]').selectOption("3");
  assert.equal(await page.locator(".av-overnight").count(), 2);
  assert.equal(await page.locator(".av-stages details").count(), 0);
  assert.ok(await night(0).locator("[data-meals]").isVisible());
  assert.ok(await night(1).locator("[data-night]").isVisible());
  await night(0).locator("[data-meals]").selectOption("both");
  await night(0).locator("[data-light]").selectOption("hour");
  await night(1).locator("[data-night]").selectOption("sleep");
  await night(1).locator("[data-hours]").selectOption("5");
  assert.equal(await night(0).locator("[data-meals]").inputValue(), "both");
  assert.equal(await night(0).locator("[data-light]").inputValue(), "hour");
  const portrait = page.viewportSize();
  for (const size of [portrait, { width: 320, height: 568 }]) {
    await page.setViewportSize(size);
    assert.ok(await page.locator(".av-leg-picker select").evaluateAll(fields =>
      fields.every(field => field.getBoundingClientRect().height >= 44)));
    assert.ok(await page.locator("#av-dialog .av-scroll").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  }
  await page.setViewportSize(portrait);
  await page.locator('[data-av="stage-estimate"]').tap();
  const report = page.getByRole("region", { name: "Bilan de l’itinéraire" });
  await report.getByRole("button", { name: "Manque dès l’étape 2" }).tap();
  assert.equal(await report.locator(".av-stage-report:visible").count(), 3);
  assert.match(await report.locator(".av-stage-report:focus h3").innerText(), /2\. Vénasque/);
  assert.ok(await page.locator('[data-av="plan-save"]').evaluate(button => {
    const { x, y, width, height } = button.getBoundingClientRect();
    return document.elementFromPoint(x + width / 2, y + height / 2) === button;
  }), "Enregistrer doit rester accessible depuis le bilan");
  await page.locator('[data-av="stage-remove"][data-id="0"]').tap();
  assert.equal(await night(0).locator("[data-hours]").inputValue(), "5");
  assert.ok(await night(0).locator("[data-hours]").isVisible());
  await page.locator('[data-av="plan-save"]').tap();
  await page.waitForFunction(() => window.savedStages);
  assert.deepEqual(await page.evaluate(() => window.savedStages), [
    { id: "2", night: "refuge", stay: { service: "sleep", hours: 5 } }, "3",
  ]);
}

async function checkFollowAlert(page) {
  const portrait = page.viewportSize();
  await page.addStyleTag({ url: "/trail.css" });
  await page.addStyleTag({ url: "/hud.css" });
  await page.addStyleTag({ url: "/mobile.css" });
  const compass = await page.evaluateHandle(async () => {
    const { navigation } = await import("/adventure-navigation.js");
    document.body.dataset.mobile = "";
    document.body.classList.add("rh-live");
    document.body.insertAdjacentHTML("beforeend",
      '<div id="race-hud" data-view="adventure"><div id="rh-mobile" style="height:100dvh">' +
      '<div id="rh-dots"><button data-page="terrain" aria-current="false">Terrain</button></div></div></div>' +
      '<div id="av-quick"><button data-av="pack" hidden>Frontale · 87 %</button>' +
      '<div id="av-celebration"><div>Succès débloqué</div></div></div>' +
      '<div id="trail-pill" class="is-alert">Suivi interrompu · pente trop raide</div>');
    return navigation(() => ({}), () => {});
  });
  for (const viewport of [portrait, { width: 320, height: 568 }, { width: 568, height: 320 }]) {
    await page.setViewportSize(viewport);
    for (const watch of [false, true]) {
      await page.evaluate(({ compass, watch }) => {
        compass.update({ adventure: true, journal: { position: [0, 0], heading: 0, watch } });
        const message = document.querySelector("#trail-pill");
        const lamp = document.querySelector('#av-quick [data-av="pack"]');
        lamp.hidden = innerHeight < innerWidth;
        // The toolbar above the status takes one row in portrait.
        lamp.style.marginTop = "48px";
        message.textContent = lamp.hidden ? "Suivi interrompu · pente trop raide"
          : watch ? "Neige fraîche sur un versant à 41°. Utilise des crampons et un piolet adaptés."
          : "Névé gelé sur un versant à 23°. Chausse des crampons.";
        // Exercise wrapping even when the host platform has a narrow fallback font.
        message.style.letterSpacing = watch && innerWidth === 320 ? "1.5px" : "";
        const pill = message.getBoundingClientRect();
        if (!pill.width || pill.left < 0 || pill.right > innerWidth) throw Error("Follow alert off screen");
        for (const control of document.querySelectorAll("#av-compass button:not([hidden]), #rh-mobile, #av-celebration, #av-quick [data-av=pack]")) {
          const box = control.getBoundingClientRect();
          if (box.width && pill.right > box.left && pill.left < box.right && pill.top < box.bottom && pill.bottom > box.top)
            throw Error(`Follow alert overlaps ${control.id || control.className} at ${innerWidth}x${innerHeight}, watch=${watch}, alert=${pill.width}x${pill.height}, top=${box.top}`);
        }
      }, { compass, watch });
    }
  }
  await compass.dispose();
  await page.setViewportSize(portrait);
}

async function run(engine, device) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage(devices[device]);
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== "http://localhost:9039") return route.abort();
      const file = url.pathname.slice(1);
      if (!file) return route.fulfill({ contentType: "text/html", body:
        '<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="adventure-tutorial.css"><link rel="stylesheet" href="adventure.css">' +
        '<link rel="stylesheet" href="adventure-character.css"><link rel="stylesheet" href="adventure-storage.css"><link rel="stylesheet" href="adventure-skills.css">' +
        '<link rel="stylesheet" href="controls.css">' +
        '<body data-adventure><section id="course" hidden></section><div id="rh-stats-info"></div><dialog id="profil-dialog" hidden></dialog>' });
      if (/^supabase\/functions\/_shared\/coros\/[\w.-]+\.js$/.test(file)) return route.fulfill({ path: file });
      if (/^assets\/fonts\/inter-[456]00\.woff2$/.test(file) ||
          file === "assets/adventure-studio.bin" || /^assets\/gear-(?:clothes|alpine|supplies|camp)\.bin$/.test(file))
        return route.fulfill({ path: join("crates/pyren3d-viewer", file) });
      if (/^(?:(?:donnees|assets|assets\/app|climbing|sports|locales)\/)?[\w.-]+\.(?:js|css|json|svg|webp|png)$/.test(file))
        return route.fulfill({ path: join("crates/pyren3d-viewer", file) });
      return route.abort();
    });
    await page.goto("http://localhost:9039/");
    await checkFollowAlert(page);
    await page.reload();
    await checkItinerary(page);
    await page.reload();
    await page.evaluate(async () => {
      document.body.insertAdjacentHTML("beforeend", '<canvas id="viewport" hidden></canvas>');
      const { adventureDesk } = await import("/adventure.js");
      adventureDesk();
      document.querySelector("#av-idle").showModal();
    });
    const saver = page.locator("#av-idle [data-battery-choice]");
    await saver.tap();
    assert.equal(await page.locator("#viewport[data-battery-saver]").count(), 1);
    await saver.tap();
    assert.equal(await page.locator("#viewport[data-battery-saver]").count(), 0);
    await page.reload();
    const result = await page.evaluate(exercise, snapshots);
    console.log(device, result);
    assert.ok(result.initial > 0 && result.kept);
    assert.equal(result.repeated, 0);
    assert.equal(result.hidden, 0);
    assert.equal(result.comparisons, 0);
    assert.equal(result.idle, 0, device + ": DOM mutations during 500 identical updates per state");
    assert.equal(result.retained, 0);
    const search = page.locator('[data-field="query"]');
    const sort = page.locator('[data-field="sort"]');
    await sort.selectOption("mass");
    assert.equal(await sort.inputValue(), "mass");
    assert.ok(await page.locator(".av-filters select").evaluateAll(fields =>
      fields.length === 2 && fields.every(field => field.getBoundingClientRect().height >= 44)));
    await sort.selectOption("");
    await search.fill("pansement");
    await page.locator('.av-grid button[data-id="pansement"]').tap();
    const closeUp = page.locator('.av-stage canvas[data-studio="ready"]');
    await closeUp.waitFor();
    // Measure the layout, independent of subpixel translation during the sheet animation.
    const height = () => closeUp.evaluate(image => parseFloat(getComputedStyle(image).height));
    const original = await height();
    const zoom = page.getByRole("button", { name: "Agrandir l’image" });
    await zoom.tap();
    assert.ok(await height() > original);
    assert.equal(await closeUp.getAttribute("tabindex"), null);
    assert.equal(await page.locator(".av-reset-item").count(), 0);
    await page.getByRole("button", { name: "Réduire l’image" }).tap();
    assert.equal(await zoom.getAttribute("aria-expanded"), "false");
    // Fractional viewport scaling can round a restored DOMRect by 1/32768 CSS px.
    assert.ok(Math.abs(await height() - original) < 0.001, "Zoom should restore the original image height");
    await page.locator('[data-av="pay"]:enabled').waitFor();
    const checkBalance = async () => {
      await page.evaluate(() => window.setShopBalance(0));
      await page.locator('[data-av="pay"]:disabled').waitFor();
      assert.match(await page.locator("[data-destination]").innerText(), /Il te manque [1-9]/);
      assert.equal(await page.locator('.av-grid [data-id="pansement"] [data-short]').count(), 1);
      await page.evaluate(() => window.setShopBalance(300));
      await page.locator('[data-av="pay"]:enabled').waitFor();
    };
    await checkBalance();
    await page.locator('#av-dialog [data-av="back"]').tap();
    assert.equal(await search.inputValue(), "pansement");
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 1100, height: 850 });
    await page.locator('.av-detail[data-item="pansement"]').waitFor();
    await checkBalance();
    await page.setViewportSize(viewport);
    await page.locator(".av-detail").waitFor({ state: "detached" });
    await page.reload();
    await checkIllustratedGear(page);
    await checkRunnerChoice(page);
    await exerciseProgress(page);
    await page.reload();
    await page.evaluate(exerciseReading, snapshots.pack);
    await page.setViewportSize({ width: 1502, height: 819 });
    await page.reload();
    await page.evaluate(exerciseReading, snapshots.pack);
    await page.setViewportSize(viewport);
    await page.reload();
    await exerciseStorageDrag(page, engine);
    await page.reload();
    await exerciseClimbing(page);
    await page.setViewportSize(viewport);
    await page.reload();
    await page.evaluate(exerciseRecorder);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.locator('[download="aventure-mesures.json"]').tap(),
    ]);
    const recording = JSON.parse(await readFile(await download.path(), "utf8"));
    assert.equal(recording.reason, "exit");
    assert.equal(recording.frames, 40);
    assert.equal(recording.peakWasmBytes, 131072);
    assert.equal(recording.samples.at(-1).width, 585);
    assert.equal(recording.batteryPoints, null);
    assert.equal(recording.manualBattery.points, 3);
    await exerciseBelay(page);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

(async () => {
  await run(chromium, "Pixel 7");
  await run(webkit, "iPhone 13");
})();
