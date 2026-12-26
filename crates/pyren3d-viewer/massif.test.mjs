import assert from "node:assert/strict";
import test from "node:test";
import { useClientForTests } from "./auth.js";
import { massifMarkup, mountMassif } from "./massif.js";

const totals = { distance_m: 12482783, ascent_m: 1832000, summits: 3546, aneto: 1247 };

test("the public panel shows only the four cumulative adventure totals", () => {
  const html = massifMarkup({ ...totals, uid: "private" });
  assert.match(html, /La vie du massif/);
  assert.match(html, /12\s482,8 km/);
  assert.match(html, /1\s832\s000 m/);
  assert.match(html, /3\s546/);
  assert.match(html, /1\s247/);
  assert.match(html, /Dont l’Aneto/);
  assert.equal(html.match(/<dd>/g).length, 4);
  assert.doesNotMatch(html, /private|<footer>|Sommet le plus gravi/);
  for (const data of [null, {}, { ...totals, ascent_m: -1 }, { distance_m: 0, ascent_m: 0, summits: 0, aneto: 0 }])
    assert.equal(massifMarkup(data), "");
});

test("even with a legacy RPC response the public panel never requests a peak catalogue", async t => {
  t.after(() => useClientForTests(null));
  const calls = [];
  useClientForTests({ rpc: async (...args) => { calls.push(args); return { data: { ...totals, top_id: 4252339778 } }; } });
  const request = t.mock.method(globalThis, "fetch", async () => Response.error());
  const output = [];
  const page = { isConnected: true, classList: { add() {} }, insertAdjacentHTML: (_, html) => output.push(html) };
  await mountMassif(page);
  assert.deepEqual(calls, []);
  await mountMassif(page, true);
  assert.deepEqual(calls, [["analytics_massif"]]);
  assert.equal(request.mock.callCount(), 0);
  assert.deepEqual(output, [massifMarkup(totals)]);
  const pending = mountMassif(page, true);
  page.isConnected = false;
  await pending;
  page.isConnected = true;
  useClientForTests({ rpc: async () => ({ error: { code: 403 }, data: totals }) });
  await mountMassif(page, true);
  assert.equal(output.length, 1);
});
