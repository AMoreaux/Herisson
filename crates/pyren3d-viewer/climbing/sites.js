import { extraHolds } from "./contact.js";
import { cliffs } from "./cliffs.js";
import { elcap } from "./elcap-data.js";
import { elCapitan } from "./elcap.js";
import { zirben } from "./zirben-data.js";

const grades = { David: ["5c", .6], Heidi: ["4b", .3], Klupa: ["4a", .25] };

function section({ name, top, scan, holds: points }) {
  const [grade, difficulty] = grades[name];
  const holds = points.map(([x, z, y, kind, slope], i) => ({ id: "p" + i, x, z, y, kind, slope }));
  const line = [];
  // The generator finds pairs of contacts on the scanned rock. First use
  // a lip with the hand, then reuse it with the foot two rows later.
  for (let i = 6; i < holds.length; i += 2) {
    line.push({ limb: "lh", holdId: holds[i].id }, { limb: "lf", holdId: holds[i-4].id },
      { limb: "rh", holdId: holds[i+1].id });
    if (i + 2 < holds.length) line.push({ limb: "rf", holdId: holds[i-3].id });
  }
  const id = "zirben-" + name.toLowerCase();
  holds.push(...extraHolds({ id }));
  holds.sort((a, b) => a.z - b.z);
  return {
    id, name: "Zirbenwald · " + name, grade, difficulty,
    top, big: true, holds, line, scan, ledges: [],
    initial: { lh: "p4", rh: "p5", lf: "p0", rf: "p1" },
  };
}

export const sites = [...zirben.map(section), elCapitan(elcap), ...cliffs];
export const heightLabel = route => String(route.top).replace(".", ",") + " m";
export const siteLabel = route => [route.name, heightLabel(route), route.grade].join(" · ");
