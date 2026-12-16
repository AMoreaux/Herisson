import test from "node:test";
import assert from "node:assert/strict";
import { savedRun, sendFeedback } from "./feedback.js";

const id = "6ccd5e2e-8a64-465e-985d-9949b9949c1b";
const stored = () => JSON.stringify({ run_id: id, name: "Privé", series: [[100, 40, 1000, 130]] });

test("only the correct saved run can be attached", () => {
  assert.equal(savedRun("bilan", id, stored), id);
  assert.equal(savedRun("course", id, stored), id);
  assert.equal(savedRun("course", "other", stored), null);
  assert.equal(savedRun("bilan", "", stored), null);
  assert.equal(savedRun("preparation", null, stored), null);
  assert.equal(savedRun("monde", null, stored), id);
  assert.equal(savedRun("monde", null, () => "{"), null);
  assert.equal(savedRun("monde", null, () => { throw Error("offline"); }), null);
});

test("inserts only the feedback fields with or without a run, without reading the inbox", async () => {
  const rows = [];
  const client = { from(table) {
    assert.equal(table, "feedback");
    return { insert(row) { rows.push(row); return { abortSignal: () => ({ error: null }) }; } };
  }};
  await sendFeedback("bug", "  Blocage  ", "bilan", id, client);
  await sendFeedback("improvement", "Ajouter un filtre", "monde", null, client);
  assert.deepEqual(rows, [
    { kind: "bug", message: "Blocage", screen: "bilan", run_id: id },
    { kind: "improvement", message: "Ajouter un filtre", screen: "monde", run_id: null },
  ]);
});

test("invalid messages never reach Supabase and rejected inserts are surfaced", async () => {
  const client = { from: () => ({ insert: () => ({ abortSignal: () => ({ error: Error("rejected") }) }) }) };
  for (const text of ["   ", "a".repeat(2001)]) {
    await assert.rejects(sendFeedback("bug", text, "course", id, client), /invalid/);
  }
  await assert.rejects(sendFeedback("bug", "Crash", "course", id, client), /rejected/);
});
