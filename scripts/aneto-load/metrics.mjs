import assert from "node:assert/strict";

export function levels(value) {
  const rooms = value.split(",").map(Number);
  assert.ok(rooms.every((n, i) => Number.isInteger(n) && n > (rooms[i - 1] ?? 0) && n <= 32),
    "Expected increasing room counts between 1 and 32");
  return rooms;
}

// Nearest rank. Preserve the sample count, especially on short smoke tests.
export function samples(values, budget) {
  assert.ok(values.length && values.every(n => Number.isFinite(n) && n >= 0), "Missing or invalid timing");
  const ordered = values.toSorted((a, b) => a - b);
  const p95 = ordered[Math.ceil(0.95 * ordered.length) - 1];
  return { count: values.length, p95, max: ordered.at(-1), ...(budget && { pass: p95 < budget }) };
}

export function verifyClaims(ids, batches) {
  assert.ok(batches.every(batch => batch.length <= 16), "Oversized lease");
  assert.deepEqual(batches.flat().sort(), ids.toSorted(), "Missing or duplicate lease");
}

export function screen(id, bib) {
  let latest;
  return {
    receive(frame, received) {
      assert.ok(frame.id === id && frame.phase === "live" && Array.isArray(frame.rows), "Unexpected race");
      assert.ok(frame.bib === bib && !!frame.me === !!bib && !frame.personal, "Wrong audience");
      assert.ok(Number.isSafeInteger(frame.now) && Number.isSafeInteger(frame.version), "Invalid clock");
      if (latest && (frame.version < latest.version ||
        (frame.version === latest.version && frame.now <= latest.now))) return;
      latest = { version: frame.version, now: frame.now, revision: frame.me?.revision, received };
    },
    age(since, version, revision) {
      if (!latest || latest.now < since || latest.version < version) return;
      assert.equal(latest.version, version);
      if (bib) assert.equal(latest.revision, revision);
      return latest.received - latest.now;
    },
  };
}
