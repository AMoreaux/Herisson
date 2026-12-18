import test from "node:test";
import assert from "node:assert/strict";
import { bibRoute, scannedBib } from "./race-phone.js";

test("camera accepts only the game's own single-use pairing QR", () => {
  const origin = "https://game.example";
  const id = "a".repeat(32), code = "c".repeat(64);
  const hash = "#dossard/" + id + "/" + code;
  assert.deepEqual(scannedBib(origin + "/" + hash, origin), { id, code });
  for (const value of [
    null, hash, "https://other.example/" + hash, origin + ".other.example/" + hash,
    origin + "/#dossard/" + id, origin + "/?next=1" + hash, origin + "/other/" + hash,
    origin + "/" + hash + "/more", "javascript:alert(1)",
  ]) assert.equal(scannedBib(value, origin), null);
});

test("only a dedicated bib fragment can enter the mobile controller", () => {
  const id = "a".repeat(32),
    code = "e".repeat(64);
  assert.deepEqual(bibRoute("#dossard/" + id + "/" + code), { id, code });
  assert.deepEqual(bibRoute("#dossard/" + id), { id, code: undefined });
  for (const hash of [
    "#competition/" + id,
    "#dossard/" + id + "/bad",
    "#dossard/" + id + "/" + code + "?next=evil",
    "#dossard//" + code,
  ]) {
    assert.equal(bibRoute(hash), null);
  }
});
