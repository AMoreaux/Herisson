// Cost per bib on the release worker, excluding the initial terrain transfer.
// Restart before each replay. A silent fallback to a full replay must fail.
import assert from "node:assert/strict";
import { raceLimitHours } from "../crates/pyren3d-viewer/race-catalog.js";
import { competitionWorker } from "../server/competition-worker.mjs";
import { raceProfile } from "../server/sectors.mjs";
import { simulationFor } from "../server/simulation.mjs";

const plan = { flasks: 2, gels: 6, climb: 60, descent: 64, poles: false, jacket: true, refill: true };
const commands = [{ at: 180, action: "pace", value: 65 }];
const round = value => Math.round(value * 10) / 10;

async function measure(route, hours) {
  const { rows, course, sectors } = raceProfile(route);
  const simulation = simulationFor(route);
  const entry = {
    id: "benchmark", route, plan, evolving: true, weather: "storm",
    limit_s: raceLimitHours(course) * 3600, aid: course.aid, summit: course.summit,
    sectorEnds: sectors.map(s => s.end), eventConfig: { seed: 2, mode: "realiste", bib: 1 },
  };
  const at = hours * 3600;
  async function fresh(request, warm = false) {
    const worker = competitionWorker(simulation.engine);
    try {
      await worker.run({ entry: { ...entry, id: "terrain" }, elapsed: 0, commands: [] }, rows);
      if (warm) await worker.run({ entry, elapsed: at, commands }, rows);
      const start = performance.now();
      const result = await worker.run({ entry, ...request }, rows);
      return { result, ms: round(performance.now() - start) };
    } finally {
      worker.close();
    }
  }
  const save = await fresh({ elapsed: at, commands, saveCheckpoint: true }, true);
  const { checkpoint } = save.result;
  assert.equal(checkpoint?.at, at, "Expected an active bib at the checkpoint");
  const pointBytes = Buffer.byteLength(JSON.stringify({ ...checkpoint, simulation }));
  const cases = [];
  for (const gapS of [299, 1799]) {
    const request = { elapsed: at + gapS, commands: [...commands, { at: at + 1, action: "pace", value: 58 }] };
    const full = await fresh(request);
    const resume = await fresh({ ...request, checkpoint });
    const { resumedAt, ...actual } = resume.result;
    assert.equal(resumedAt, at, "The worker ignored the checkpoint");
    assert.deepEqual(actual, full.result);
    cases.push({ hours, gapS, pointBytes, saveMs: save.ms, replayMs: full.ms, resumeMs: resume.ms });
  }
  return cases;
}

console.table([
  ...await measure("aneto", 2),
  ...await measure("parking-way-34983460--tour-pyrenees-330--boucle", 12),
]);
