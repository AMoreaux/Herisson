// Local wall coordinates in metres, as on the practice wall. Each pair of
// holds is reused by the feet two rows later. This gives a continuous line
// that can be followed in reverse even if the player leaves their pack below.
function cliff(id, name, grade, difficulty, top, seed, kinds) {
  const random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
  const holds = [], line = [], ledges = [];
  function add(x, z, kind = "bac") {
    const n = holds.length;
    const hold = {
      id: "p" + n, x, y: -(2 + (n * 7) % 4) / 100, z, kind,
      slope: (random() - .5) * .58,
    };
    holds.push(hold);
    return hold.id;
  }

  // The six starting holds have the same placement as Premiers pas.
  add(-.25, .10);
  add(.27, .30);
  let feet = [add(-.22, .58), add(.27, .95)];
  let hands = [add(-.24, 1.30), add(.23, 1.55)];
  const initial = { lh: hands[0], rh: hands[1], lf: "p0", rf: "p1" };
  const rows = Math.round((top - 1.30) / .66);
  let centre = 0, bend = 0, remaining = 0;
  // An early ledge lets the player try a first bivouac and return to the
  // pack before the longer stretches between resting places.
  let ledge = 5 + Math.floor(random() * 3);
  let branch = 3;
  for (let row = 1; row <= rows; row++) {
    // Alternate long oblique cracks and shorter traverses. Limit the lateral
    // shift per row so the trailing foot can still reach the next foothold.
    if (!remaining) {
      bend = (centre > 0 ? -1 : 1) * (.28 + .30 * random());
      remaining = 5 + Math.floor(random() * 5);
    }
    centre += (bend - centre) / remaining;
    remaining--;
    const summit = row === rows;
    const rest = row === ledge && rows - row >= 5;
    const z = summit ? top : 1.30 + row * (top - 1.30) / rows + .08 * (random() - .5);
    const rise = summit ? 0 : .19 + .08 * random();
    const kind = () => summit || Math.abs(ledge - row) <= 2 ? "bac" : kinds[Math.floor(random() * kinds.length)];
    const left = centre - .19 - .10 * random(), right = centre + .19 + .10 * random();
    const next = [add(left, z, kind()), add(right, z + rise, kind())];
    line.push({ limb: "lh", holdId: next[0] }, { limb: "lf", holdId: feet[0] },
      { limb: "rh", holdId: next[1] });
    if (!summit) line.push({ limb: "rf", holdId: feet[1] });
    feet = hands;
    hands = next;
    if (rest) {
      ledges.push(z);
      ledge += 12 + Math.floor(random() * 9);
    }
    if (row === branch && !summit) {
      // A second line of positive edges on the inside of a bend. Keep at
      // least 40 cm of separation from either main hold for touch selection.
      const side = centre > 0 ? -1 : 1;
      add((side < 0 ? left : right) + side * (.40 + random() * .08), z + rise * .5);
      branch += 2 + Math.floor(random() * 4);
    }
  }
  holds.sort((a, b) => a.z - b.z);
  return { id, name, grade, difficulty, top, big: true, initial, holds, line, ledges };
}

export const cliffs = [
  cliff("eperon", "Éperon des Isards", "4", .25, 180, 782, ["bac", "bac", "pince", "bac", "plat"]),
  cliff("ombree", "Dièdre de l’Ombrée", "5a", .5, 360, 268, ["pince", "plat", "bac", "reglette", "bac"]),
  cliff("neve", "Muraille du Névé", "6a", .75, 720, 425, ["reglette", "pince", "plat", "reglette", "bac"]),
];
