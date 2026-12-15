import { test } from "node:test";
import assert from "node:assert/strict";
import { isMobileDevice } from "./startup.js";

test("phones stay blocked in landscape and with a mouse connected", () => {
  for (const userAgent of ["iPhone", "Android 15", "Firefox Mobile"]) {
    assert.equal(isMobileDevice({ userAgent }, false), true);
  }
  assert.equal(isMobileDevice({ userAgentData: { mobile: true } }, false), true);
});

test("tablets include desktop-mode iPadOS and touch-only browsers", () => {
  assert.equal(isMobileDevice({ userAgentData: { mobile: false, platform: "Android" } }, false), true);
  assert.equal(isMobileDevice({ userAgent: "Macintosh", maxTouchPoints: 5 }, false), true);
  assert.equal(isMobileDevice({ userAgent: "Linux", maxTouchPoints: 5 }, true), true);
});

test("computers stay available in small windows and with touchscreens", () => {
  for (const userAgent of ["Windows NT 10.0", "CrOS", "Macintosh", "Linux x86_64"]) {
    assert.equal(isMobileDevice({ userAgent, maxTouchPoints: 0 }, false), false);
  }
  assert.equal(isMobileDevice({ userAgent: "Windows NT 10.0", maxTouchPoints: 10 }, true), false);
  assert.equal(isMobileDevice({ userAgent: "Linux", maxTouchPoints: 10 }, false), false);
});
