import test from "node:test";
import assert from "node:assert/strict";
import { coursePip, startFrames } from "./course-pip.js";

function host() {
  const events = new EventTarget();
  return Object.assign(events, {
    performance: { now: () => 123 },
    pending: new Set(),
    requestAnimationFrame(fn) { this.pending.add(fn); return fn; },
    cancelAnimationFrame(fn) { this.pending.delete(fn); },
    close() { this.dispatchEvent(new Event("pagehide")); },
  });
}

test("solo and adventure PiP transfer the single clock, preserves decisions and restores the canvas", async () => {
  const win = host(), pip = host(), canvas = {}, button = { setAttribute() {} };
  const nodes = { time: {}, span: {}, button: {}, b: {}, "aside header button": {}, ".supply-menu": { querySelector: () => ({}) }, nav: { children: [] }, p: {} };
  const changes = [];
  const controls = {
    colors: ["gray", "blue", "green", "yellow", "orange", "red"],
    changeIntensity: (value, commit) => changes.push([value, commit]),
  };
  nodes[".progress"] = {};
  nodes[".water"] = { setAttribute() {} };
  nodes[".energy"] = { setAttribute() {} };
  nodes.input = { style: { setProperty(key, value) { this[key] = value; } }, matches: () => false, setAttribute() {} };
  nodes.em = {};
  nodes.output = { style: {} };
  nodes.i = { style: { setProperty(key, value) { this[key] = value; } } };
  nodes['[role="meter"]'] = { setAttribute(key, value) { this[key] = value; } };
  const state = { intensity: 65, effort: 0.63, zone: 2, band: "Z2 · Endurance", bpm: 142,
    thresholds: [0.5, 0.6, 0.7, 0.8, 0.9, 1], id: "run", timer: "00:12", stats: "20 m", paused: false, blocked: false };
  const sources = {};
  nodes.nav.ownerDocument = { createElement: () => ({}) };
  nodes.nav.replaceChildren = (...buttons) => nodes.nav.children = buttons;
  let pauses = 0, timestamp;
  globalThis.window = win;
  globalThis.document = Object.assign(new EventTarget(), {
    body: { hasAttribute: () => false },
    getElementById: id => id === "viewport" ? canvas : sources[id],
    createComment: () => ({ replaceWith(el) { el.ownerDocument = document; } }),
  });
  canvas.before = () => {};
  pip.document = Object.assign(new EventTarget(), {
    documentElement: {},
    body: {
      prepend(el) { el.ownerDocument = pip.document; },
      toggleAttribute(name, on) { this[name] = on; },
    },
    querySelector: key => nodes[key],
  });
  try {
    coursePip(button)(state);
    assert.equal(button.onclick, undefined);
    win.documentPictureInPicture = { requestWindow: async () => pip };
    startFrames(t => timestamp = t);
    const update = coursePip(button, () => pauses++, controls);
    update(state);
    await button.onclick();
    assert.equal(nodes.input.valueAsNumber, 65);
    nodes.input.valueAsNumber = 72;
    nodes.input.oninput();
    assert.equal(nodes.em.textContent, "72 %");
    nodes.input.onchange();
    assert.deepEqual(changes, [[72, false], [72, true]]);
    assert.equal(nodes.output.textContent, "Z2 · 142 bpm");
    assert.equal(nodes.i.style["--position"], "63%");
    assert.equal(nodes.input.style["--zones"], nodes.i.style.background);
    assert.equal(nodes[".progress"].hidden, true);
    assert.equal(nodes[".water"].hidden, true);
    assert.match(nodes.i.style.background, /green 60% 70%/);
    update({ ...state, intensity: 75, paused: true, effort: 0.75, zone: 3 });
    assert.equal(nodes.input.valueAsNumber, 75);
    assert.equal(nodes.input.disabled, false);
    assert.equal(nodes.output.style.color, "yellow");
    assert.equal(win.pending.size, 0);
    assert.equal(pip.pending.size, 1);
    assert.equal(canvas.ownerDocument, pip.document);
    assert.equal(pip.document.body["data-navigation"], false);
    [...pip.pending][0]();
    assert.equal(timestamp, 123);
    nodes.button.onclick();
    assert.equal(nodes.b.hidden, true);
    update({ ...state, reason: "Crampe musculaire" });
    assert.equal(nodes.b.hidden, false);
    assert.equal(nodes.b.textContent, "Crampe musculaire");
    assert.equal(nodes.span.textContent, state.stats);
    assert.equal(nodes.button.disabled, false);
    const sent = [];
    const action = label => ({
      textContent: label, querySelector: () => null, hasAttribute: () => false,
      dataset: {}, disabled: false, click: () => sent.push(label),
    });
    let responses = [action("Boire"), action("Passer cette fois")];
    const overlay = sources["sortie-overlay"] = {
      hidden: false, querySelector: () => null, querySelectorAll: () => responses,
    };
    const alert = { ...state, paused: true, blocked: true, reason: "Réserves basses" };
    update(alert);
    assert.equal(nodes.input.disabled, true);
    nodes.input.onchange();
    assert.deepEqual(changes, [[72, false], [72, true]]);
    const stale = nodes.nav.children[0];
    update(alert);
    assert.equal(nodes.nav.children[0], stale);
    responses = [action("Manger")];
    stale.onclick({detail: 1});
    assert.deepEqual(sent, []);
    update(alert);
    nodes.nav.children[0].onclick({detail: 1});
    assert.deepEqual(sent, ["Manger"]);
    assert.equal(nodes.nav.children[0].disabled, true);
    assert.equal(nodes.b.textContent, "Réserves basses");
    nodes.button.onclick();
    assert.equal(pauses, 1);
    assert.equal(nodes.button.disabled, true);
    overlay.hidden = true;
    const back = action("Retour");
    const modes = [action("Éco"), { ...action("Batterie"), hidden: true }];
    const lamp = {
      querySelector: () => null,
      querySelectorAll: () => modes,
    };
    const dialog = sources["rh-incidents"] = {
      open: true,
      querySelector: key => key === "[data-light]" ? lamp : key.includes("[data-back]") ? back : null,
    };
    update({ ...alert, reason: "Frontale" });
    assert.equal(nodes.nav.children.length, 1);
    nodes.nav.children[0].onclick({detail: 1});
    nodes.button.onclick();
    assert.deepEqual(sent, ["Manger", "Éco", "Retour"]);
    dialog.open = false;
    update(state);
    assert.equal(nodes.nav.children.length, 0);
    assert.equal(nodes.b.hidden, true);
    update(null);
    assert.equal(canvas.ownerDocument, document);
    assert.equal(pip.pending.size, 0);
    assert.equal(win.pending.size, 1);
    assert.equal(button.hidden, true);
    update(state);
    const opening = button.onclick();
    update(null);
    await opening;
    assert.equal(canvas.ownerDocument, document);
    assert.equal(win.pending.size, 1);
    const adventure = { ...state, id: "adventure", adventure: true, intensity: 48 };
    update(adventure);
    await button.onclick();
    assert.equal(nodes.input.valueAsNumber, 48);
    assert.equal(pip.document.body["data-navigation"], true);
    update({ ...adventure, paused: true });
    assert.equal(pip.document.body["data-navigation"], false);
    update(adventure);
    assert.equal(pip.document.body["data-navigation"], true);
    update({ ...adventure, reason: "Secours en cours" });
    assert.equal(pip.document.body["data-navigation"], false);
    const resolve = action("Se reposer");
    sources["av-dialog"] = { open: true, querySelectorAll: () => [resolve] };
    update({ ...adventure, reason: "Imprévu", blocked: true });
    assert.equal(pip.document.body["data-navigation"], false);
    assert.equal(nodes.input.disabled, true);
    nodes.nav.children[0].onclick({detail: 1});
    assert.equal(sent.at(-1), "Se reposer");
    update(null);
  } finally {
    delete globalThis.window;
    delete globalThis.document;
  }
});
