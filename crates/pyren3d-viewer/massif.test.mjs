import assert from "node:assert/strict";
import test from "node:test";
import { names } from "../../scripts/stage-peaks.mjs";
import { useClientForTests } from "./auth.js";
import { massifMarkup, mountMassif } from "./massif.js";

const totals = { distance_m: 12482783, ascent_m: 1832000, summits: 3546, aneto: 1247, top_id: 4252339778 };

test("the public panel only formats community totals and escapes the peak name", () => {
  const html = massifMarkup({ ...totals, uid: "private" }, "Pic <nord> & sud");
  assert.match(html, /La vie du massif/);
  assert.match(html, /12\s482,8 km/);
  assert.match(html, /1\s832\s000 m/);
  assert.match(html, /3\s546/);
  assert.match(html, /1\s247/);
  assert.match(html, /Pic &lt;nord&gt; &amp; sud/);
  assert.doesNotMatch(html, /private|4252339778/);
  assert.doesNotMatch(massifMarkup(totals), /Sommet le plus gravi/);
  for (const data of [null, {}, { ...totals, ascent_m: -1 }, { distance_m: 0, ascent_m: 0, summits: 0, aneto: 0 }])
    assert.equal(massifMarkup(data), "");
});

test("the public RPC loads the name from the generated game catalogue and tolerates its absence", async t => {
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
    useClientForTests(null);
  });
  const calls = [];
  useClientForTests({ rpc: async (...args) => { calls.push(args); return { data: totals }; } });
  globalThis.fetch = async path => path === "assets/massif-peaks.json" ? Response.json(names) : Response.error();
  const output = [];
  const page = { isConnected: true, classList: { add() {} }, insertAdjacentHTML: (_, html) => output.push(html) };
  await mountMassif(page);
  assert.deepEqual(calls, []);
  await mountMassif(page, true);
  assert.deepEqual(calls, [["analytics_massif"]]);
  assert.match(output[0], /Pico Aneto/);
  globalThis.fetch = async () => { throw Error("offline"); };
  await mountMassif(page, true);
  assert.match(output[1], /La vie du massif/);
  assert.doesNotMatch(output[1], /Sommet le plus gravi/);
  const pending = mountMassif(page, true);
  page.isConnected = false;
  await pending;
  page.isConnected = true;
  useClientForTests({ rpc: async () => ({ error: { code: 403 }, data: totals }) });
  await mountMassif(page, true);
  assert.equal(output.length, 2);
});
