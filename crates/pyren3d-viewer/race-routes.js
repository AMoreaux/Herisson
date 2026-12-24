import { assetUrl } from "./public-assets.js";
import { catalogue } from "./itineraries.js";
import { courses } from "./race-catalog.js";
import { distances } from "./course-map.js";

// The gallery and catalogue can link to the same loop. Keep a single ID
// for invitations, personal records and plans saved before the rematch.
export function raceAtlas(entries, featured, { edges, paths }) {
  const index = new Map(entries.map((r) => [r.id, r]));
  for (const card of featured) {
    const entry = entries.find((r) =>
      r.kind === "boucle" && r.start === card.start && r.dest === card.dest);
    if (!entry) continue;
    const loop = { ...entry, ...card, path: entry.id };
    index.set(entry.id, loop);
    index.set(card.id, loop);
  }
  return (id, retired) => {
    const archive = retired && Object.hasOwn(retired, id) ? retired[id] : undefined;
    const entry = archive ? { ...archive, id, retired: true } : index.get(id);
    if (!entry) return;
    if (Object.hasOwn(courses, entry.id)) return { ...entry, ...courses[entry.id] };
    const legs = archive?.legs ?? paths[entry.path ?? id];
    if (!legs) return;
    const points = [], grades = [];
    for (const leg of legs) {
      const edge = edges[Math.abs(leg) - 1];
      const step = leg > 0 ? 3 : -3;
      for (let i = leg > 0 ? 1 : edge.length - 3; i > 0 && i < edge.length; i += step) {
        const x = edge[i] / 10, y = edge[i + 1] / 10;
        const last = points.at(-1);
        if (last && last[0] === x && last[1] === y) continue;
        points.push([x, y, edge[i + 2] / 100]);
        grades.push(edge[0]);
      }
    }
    const { m } = entry;
    const arc = distances(points);
    const scale = m / arc.at(-1);
    const peak = points.reduce((best, p, i) => p[2] > points[best][2] ? i : best, 0);
    const summit = Math.round(arc[peak] * scale);
    const aid = Math.round(m / 2);
    const i = arc.findIndex((d) => d * scale >= aid);
    const t = (aid / scale - arc[i - 1]) / (arc[i] - arc[i - 1]);
    const aidAlt = Math.round(points[i - 1][2] * (1 - t) + points[i][2] * t);
    return {
      ...entry, name: entry.name ?? entry.dest, points, grades,
      summit, peakAlt: Math.round(points[peak][2]),
      aid, aidAlt,
    };
  };
}

let pending, archiveRequest;
export async function loadRaceRoute(id, featured, { existing = false } = {}) {
  if (Object.hasOwn(courses, id)) {
    return { ...featured.find((r) => r.id === id), ...courses[id] };
  }
  // Solo play and legacy races need no extra download.
  pending ??= Promise.all([
    catalogue(),
    fetch(assetUrl("assets/race-trails.json")).then((response) => response.json()),
  ]).then(([entries, atlas]) => raceAtlas(entries, featured, atlas)).catch((error) => {
    pending = null;
    throw error;
  });
  const lookup = await pending;
  let route = lookup(id);
  // Only a previously created race can need the retired paths.
  if (!route && existing) {
    archiveRequest ??= fetch(assetUrl("assets/race-archive.json")).then((response) => response.json()).catch((error) => {
      archiveRequest = null;
      throw error;
    });
    route = lookup(id, await archiveRequest);
  }
  if (!route) throw new Error("Tracé de compétition introuvable.");
  return route;
}
