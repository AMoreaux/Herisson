import { cliffs } from "./cliffs.js";

// Each sample is one vertical metre above the previous one. Only the image
// abscissa needs conversion, depth is already in metres, positive into rock.
function profile(scan, z) {
  const i = Math.min(scan.top - 1, Math.max(0, Math.floor(z)));
  const t = Math.min(1, Math.max(0, z - i));
  const a = scan.line[i], b = scan.line[i + 1];
  return {
    x: (a[0] + t * (b[0] - a[0])) * scan.width,
    depth: a[2] + t * (b[2] - a[2]),
  };
}

// Estimate the best shelf in each playable interval by looking for rock
// that recedes above the feet. All bivouac positions are fictional.
function shelves(rows) {
  const indices = [];
  for (let first = 5, last = 7; first < rows.length - 4;) {
    let best = first;
    for (let i = first + 1; i <= last && i < rows.length - 4; i++) {
      if (rows[i].recess > rows[best].recess) best = i;
    }
    indices.push(best);
    first = best + 12;
    last = best + 19;
  }
  return indices;
}

export function elCapitan(scan) {
  const { top } = scan;
  const count = Math.round((top - 1.30) / .66);
  const rows = Array.from({ length: count + 1 }, (_, i) => {
    const z = i === count ? top : 1.30 + i * (top - 1.30) / count;
    const below = profile(scan, z - 1), here = profile(scan, z), above = profile(scan, z + 1);
    const lip = 2 * here.depth - below.depth - above.depth;
    return {
      z: i === count ? top : z + .035 * Math.tanh(4 * lip),
      drift: (above.x - below.x) / 2,
      recess: above.depth - here.depth,
      lip,
    };
  });
  const rests = shelves(rows);
  const ledges = rests.map(i => rows[i].z);
  const restingRows = new Set(rests.flatMap(i => [i - 2, i - 1, i, i + 1, i + 2]));
  const line = [];
  const initial = { ...cliffs[0].initial };
  const holds = cliffs[0].holds.slice(0, 6).map(p => ({ ...p }));
  let feet = [holds[2].id, holds[3].id], hands = [initial.lh, initial.rh];
  let centre = 0, branch = 3;
  for (let i = 1; i <= count; i++) {
    const { z, drift, recess, lip } = rows[i];
    const summit = i === count;
    // The scan cannot resolve individual holds. Compress the measured
    // traverse into the local reach envelope and model protrusions in cm.
    const edge = Math.tanh(3 * lip);
    const bend = Math.tanh(2 * drift + .5 * edge);
    centre += Math.max(-.16, Math.min(.16, .50 * bend - centre));
    const width = .25 + .04 * edge;
    const rise = summit ? 0 : .23 + .035 * Math.tanh(2 * recess);
    const rest = summit || restingRows.has(i);
    function add(x, height, kind) {
      const id = "p" + holds.length;
      holds.push({ id, x, y: -.035 + .015 * edge, z: height, kind, slope: .29 * bend });
      return id;
    }
    function grip(side) {
      if (rest || lip < -.18) return "bac";
      if (side * drift > .12) return "pince";
      return recess > .12 ? "plat" : "reglette";
    }
    const left = add(centre - width, z, grip(-1));
    if (i === branch && !summit) {
      const side = centre > 0 ? -1 : 1;
      add(centre + side * (width + .42), z + rise / 2, "bac");
      branch += Math.abs(lip) > .12 ? 2 : 4;
    }
    const right = add(centre + width, z + rise, grip(1));
    line.push({ limb: "lh", holdId: left }, { limb: "lf", holdId: feet[0] },
      { limb: "rh", holdId: right });
    if (!summit) line.push({ limb: "rf", holdId: feet[1] });
    feet = hands;
    hands = [left, right];
  }
  return {
    id: "elcap", name: "El Capitan", grade: "6b", difficulty: 1, big: true,
    top, initial, holds, ledges, line, scan: { ...scan, src: "assets/climbing/elcap.webp" },
  };
}
