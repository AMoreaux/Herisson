import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { needsInstallation } from "./pwa.js";
import { alertsMarkup, decisionTarget } from "./race-alerts.js";

test("three levels, an independent test, and Home Screen guidance only on iOS browsers", () => {
  const markup = alertsMarkup();
  assert.doesNotMatch(markup, /<details|<summary|<select|data-save-alerts/);
  assert.deepEqual(Array.from(markup.matchAll(/data-level="([^"]+)"/g), (m) => m[1]), ["off", "key", "all"]);
  assert.match(markup, /Tester mes notifications/);
  assert.equal(decisionTarget("soon"), "[data-edit-plan]");
  assert.equal(decisionTarget("test"), "[data-race-alerts]");
  assert.equal(needsInstallation({ userAgent: "iPhone" }, false), true);
  assert.equal(needsInstallation({ userAgent: "Macintosh", maxTouchPoints: 5 }, false), true);
  assert.equal(needsInstallation({ userAgent: "iPhone" }, true), false);
  assert.equal(needsInstallation({ userAgent: "Android" }, false), false);
  assert.equal(decisionTarget("aid"), "[data-race-act=refill]:not([hidden]), [data-race-act=cup]");
  assert.equal(decisionTarget("rain"), "[data-race-act=jacket]");
  for (const key of ["summit", "last", "pass42"]) assert.equal(decisionTarget(key), "[data-pace-slider]");
  assert.equal(decisionTarget("https://example.com"), undefined);
});

test("notification clicks focus the right bib or launch a fixed same-origin route without a token", async () => {
  const handlers = {},
    opened = [],
    pages = [],
    messages = [];
  const self = {
    addEventListener(name, fn) {
      handlers[name] = fn;
    },
    location: { origin: "https://race.test" },
    clients: { matchAll: async () => pages, openWindow: (url) => opened.push(url) },
    registration: { showNotification: async (_, options) => options.data },
  };
  runInNewContext(readFileSync(new URL("./race-worker.js", import.meta.url), "utf8"), { self, URL });
  const id = "e".repeat(32);
  let done;
  const waitUntil = (p) => {
    done = p;
  };
  async function click(mobile) {
    handlers.push({
      data: { json: () => ({ id, text: "Pluie", key: "rain", mobile, token: "secret" }) },
      waitUntil,
    });
    const data = await done;
    assert.equal(data.token, undefined);
    handlers.notificationclick({ notification: { close() {}, data }, waitUntil });
    await done;
  }
  await click(true);
  await click(false);
  assert.deepEqual(opened, [
    "https://race.test/?decision=rain#dossard/" + id,
    "https://race.test/?decision=rain#competition/" + id,
  ]);
  pages.push({
    url: "https://race.test/#dossard/" + id,
    focus: async () => {},
    postMessage: (m) => messages.push(m),
  });
  await click(true);
  assert.equal(opened.length, 2);
  assert.equal(messages[0].key, "rain");
});
