import test from "node:test";
import assert from "node:assert/strict";
import { bibRoute } from "./race-phone.js";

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
