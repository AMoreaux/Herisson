// Original low-poly illustrations. Dimensions and colours describe the graphics
// only. The catalogue remains the source of technical data and gameplay effects.
import { product } from "./race-catalog.js";

const ink = "#182536",
  rubber = "#29374a",
  steel = "#a9c5d5",
  snow = "#f3f5ea";
const gold = "#ffc443",
  orange = "#ff7337",
  blue = "#55c8e9",
  red = "#ee4245";
const both = [-1, 1],
  tau = 2 * Math.PI;
const ellipse = (n, point) =>
  Array.from({ length: n }, (_, i) => point(Math.cos((tau * i) / n), Math.sin((tau * i) / n)));
const cross = ([x, y, z], [a, b, c]) => [y * c - z * b, z * a - x * c, x * b - y * a];
const unit = (v) => {
  const norm = Math.hypot(...v);
  return v.map((x) => x / norm);
};

// Connect profiles in any plane, including a shoe section or a tent arch.
export function geometry(faces) {
  function quad(a, b, c, d, color) {
    faces.push([a, b, c, color], [a, c, d, color]);
  }
  function loft(rings, color, closed = true) {
    for (let i = 1; i < rings.length; i++) {
      const a = rings[i - 1],
        b = rings[i];
      for (let j = 0; j < a.length - (closed ? 0 : 1); j++) {
        const k = (j + 1) % a.length;
        quad(a[j], b[j], b[k], a[k], Array.isArray(color) ? color[i - 1] : color);
      }
    }
  }
  function profile(x, y, z, rings, color, n = 16) {
    loft(
      rings.map(([h, w, d = w, dx = 0, dz = 0]) => ellipse(n, (u, v) => [x + dx + w * u, y + h, z + dz + d * v])),
      color,
    );
  }
  function box(x, y, z, w, h, d, color) {
    const ring = (dy) => [
      [x - w, y + dy, z - d],
      [x + w, y + dy, z - d],
      [x + w, y + dy, z + d],
      [x - w, y + dy, z + d],
    ];
    const a = ring(-h),
      b = ring(h);
    loft([a, b], color);
    quad(...a, color);
    quad(...b.reverse(), color);
  }
  function rod(a, b, r, color, n = 8, end = r) {
    const axis = unit(b.map((v, i) => v - a[i]));
    const u = unit(cross(axis, Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])),
      v = cross(u, axis);
    const circle = (p, s) => ellipse(n, (c, t) => p.map((x, i) => x + s * (u[i] * c + v[i] * t)));
    loft([Array(n).fill(a), circle(a, r), circle(b, end), Array(n).fill(b)], color);
  }
  function line(points, r, color) {
    for (let i = 1; i < points.length; i++) rod(points[i - 1], points[i], r, color, 6);
  }
  function loop(x, y, z, w, h, r, color) {
    const points = ellipse(24, (u, v) => [x + w * u, y + h * v, z]);
    line([...points, points[0]], r, color);
  }
  function body(x, y, z, w, h, d, c, dx = 0, dz = 0) {
    profile(
      x,
      y,
      z,
      [
        [0, 0, 0],
        [0.09 * h, 0.79 * w, 0.79 * d],
        [0.32 * h, w, d, dx * 0.32, dz * 0.32],
        [0.79 * h, w * 0.91, d * 0.91, dx * 0.8, dz * 0.8],
        [0.97 * h, w * 0.7, d * 0.72, dx, dz],
        [h, 0, 0, dx, dz],
      ],
      c,
      12,
    );
  }
  return { quad, loft, profile, box, rod, line, loop, body };
}

function shoe({ loft, box, profile, line, rod }, x, id, color, accent) {
  const rock = id === "chaussures-roche",
    race = id.includes("pulsar");
  const cuff = rock ? 29 : 0;
  // Heel to toe: longitudinal position, half-width, sole height, instep.
  const stations = [
    [-110, 0, 23, 85],
    [-104, 33, 24, 105 + cuff],
    [-86, 48, 25, 100 + cuff],
    [-55, 50, 24, 99 + cuff],
    [-24, 46, 22, 94 + cuff],
    [2, 45, 20, 110 + cuff],
    [32, 49, 18, 98],
    [61, 55, 17, 79],
    [94, 60, 16, 63],
    [126, 58, 16, 55],
    [151, 53, 18, 54],
    [174, 42, 23, 52],
    [188, 23, 30, 48],
    [193, 0, 37, 42],
  ];
  const pt = (u, y, z) => [x + u / 1000, y / 1000, z / 1000];
  const band = (levels, colors) =>
    loft(
      levels.map(([w, h]) => stations.map(([z, b, y]) => pt(w * b, y + h, z))),
      colors,
      false,
    );
  for (const s of both) {
    band(
      [
        [0, -32],
        [s * 1.04, -32],
        [s * 1.09, -24],
        [s * 1.1, -21],
        [s * 1.06, -6],
        [s * 1.02, 0],
        [0, 0],
      ],
      [rubber, ink, rubber, snow, race ? accent : steel, ink],
    );
  }
  for (const [z, b, y] of stations.slice(1, -1)) {
    for (const s of both)
      box(x + s * b * 0.00067, (y - 34) / 1000, z / 1000, b * 0.00032, race ? 0.002 : 0.004, 0.008, ink);
  }
  const upper = stations.map(([z, b, y, h]) =>
    [
      [-1, 0],
      [-1.01, 0.24],
      [-0.86, 0.71],
      [-0.54, 0.95],
      [0, 1],
      [0.54, 0.95],
      [0.86, 0.71],
      [1.01, 0.24],
      [1, 0],
    ].map(([u, t]) => pt(u * b, y + (h - y) * t, z)),
  );
  loft(
    upper,
    stations.slice(1).map((_, i) => (i < 2 || i >= 10 ? rubber : color)),
  );
  for (const s of both) {
    // Protective rand, lateral support ribs, toe bumper and heel pull tab.
    const edge = stations.map(([z, b, y, h]) => [
      pt(s * b * 1.025, y - 1, z),
      pt(s * b * 1.025, y + (h - y) * (z > 143 || z < -70 ? 0.55 : 0.16), z),
    ]);
    loft(edge, ink, false);
    // Follow the changing width and height instead of cutting through the toe.
    const sidePoint = (z, t, extra = 1.6) => {
      const i = stations.findIndex(([d]) => d >= z);
      const [a, w, b, h] = stations[i - 1],
        [c, v, d, k] = stations[i];
      const blend = (lo, hi) => lo + ((hi - lo) * (z - a)) / (c - a);
      const width = blend(w, v);
      const f = t < 0.24 ? 1.02 : t < 0.71 ? 1.01 - (0.15 * (t - 0.24)) / 0.47 : 0.86 - (0.32 * (t - 0.71)) / 0.24;
      return pt(s * (width * f + extra), blend(b, d) * (1 - t) + blend(h, k) * t, z);
    };
    for (const [i, [start, end]] of [
      [-69, -12],
      [-42, 7],
      [-12, 25],
      [22, 43],
      [62, 61],
      [105, 79],
    ].entries()) {
      const strips = [0.06, 0.24, 0.47, 0.71, 0.89].map((t) => {
        const z = start + (end - start) * t,
          r = 8 - 4 * t;
        return [sidePoint(z - r, t), sidePoint(z + r, t)];
      });
      loft(strips, i % 2 ? accent : rubber, false);
    }
    const stripe = [
      [-83, 0.55],
      [-56, 0.44],
      [-24, 0.37],
      [2, 0.34],
      [32, 0.4],
      [61, 0.51],
      [76, 0.59],
      [94, 0.68],
      [107, 0.71],
    ];
    loft(
      stripe.map(([z, t]) => [sidePoint(z, t - 0.046, 5), sidePoint(z, t + 0.046, 5)]),
      snow,
      false,
    );
  }
  profile(
    x,
    0,
    -0.052,
    [
      [0.085, 0.047, 0.042],
      [0.104 + cuff / 1000, 0.046, 0.05],
      [0.11 + cuff / 1000, 0.033, 0.041],
      [0.108 + cuff / 1000, 0, 0],
    ],
    [color, rubber, ink],
  );
  line([pt(0, 94 + cuff, -97), pt(0, 122 + cuff, -105), pt(0, 113 + cuff, -89)], 0.005, accent);
  const tongue = [
    [-7, 121 + cuff],
    [7, 111 + cuff],
    [25, 104 + cuff * 0.3],
    [43, 94],
    [61, 83],
    [79, 74],
    [97, 66],
  ];
  loft(
    tongue.map(([z, h]) => [pt(-31, h - 6, z), pt(0, h, z), pt(31, h - 6, z)]),
    rubber,
    false,
  );
  for (let i = 1; i < 6; i++) {
    const [z, y] = tongue[i],
      [nz, ny] = tongue[i + 1];
    for (const s of both) {
      const eye = pt(s * 34, y - 9, z);
      rod(eye, pt(s * 29, y - 4, z), 0.0045, accent);
      if (i < 5) line([eye, pt(0, (y + ny) / 2 + 5, z + 9), pt(-s * 34, ny - 9, nz)], 0.0022, snow);
    }
  }
  line([pt(-34, 65, 79), pt(0, 77, 79), pt(34, 65, 79)], 0.0022, snow);
  box(x, 0.118 + cuff / 1000, -0.002, 0.014, 0.005, 0.009, accent);
}

function camp({ profile, box, rod, line, loop, loft, quad }, id, color, accent) {
  const [type, variant] = id.split("-");
  const large = ["altitude", "montagne", "camp", "230", "rando"].includes(variant);
  switch (type) {
    case "tente": {
      const h = large ? 1.38 : 1.04,
        w = large ? 1.16 : 0.91;
      const arch = (z, k) =>
        Array.from({ length: 15 }, (_, i) => [
          w * k * Math.cos((i * Math.PI) / 14),
          h * k * Math.sin((i * Math.PI) / 14),
          z,
        ]);
      const frames = [arch(-1, 0.73), arch(-0.49, 1), arch(0.52, 1), arch(1, 0.83)];
      loft(frames, [accent, color, accent], false);
      box(0, 0, 0, w * 0.94, 0.055, 1.03, ink);
      for (const row of frames) line(row, 0.024, steel);
      for (const z of [-1, 1]) {
        const face = frames[z === 1 ? 3 : 0];
        loft([face, face.map(() => [0, 0, z])], color, false);
        const door = arch(z * 1.012, 0.59);
        loft([door, door.map(() => [0, 0, z * 1.012])], rubber, false);
        line(door, 0.024, snow);
        for (const s of both)
          line(
            [
              [s * w * 0.58, h * 0.55, z],
              [s * w * 1.27, 0, z * 1.26],
            ],
            0.009,
            gold,
          );
      }
      break;
    }
    case "tarp": {
      const h = large ? 1.3 : 0.92;
      for (const s of both) {
        quad([0, h, 1], [0, h, -1], [s * 1.24, 0.12, -1], [s * 1.24, 0.12, 1], s > 0 ? color : accent);
        rod([0, 0, s], [0, h + 0.07, s], 0.023, steel);
        line(
          [
            [0, h, s],
            [0, 0, 1.53 * s],
          ],
          0.012,
          orange,
        );
        for (const t of both)
          line(
            [
              [0, h, s],
              [1.24 * t, 0.12, s],
              [1.49 * t, 0, 1.16 * s],
            ],
            0.014,
            ink,
          );
      }
      break;
    }
    case "duvet":
    case "matelas": {
      const bag = type === "duvet",
        thick = bag ? (large ? 0.21 : 0.14) : variant === "mousse" ? 0.03 : 0.07;
      for (let i = 0; i < 13; i++) {
        const w = bag ? 0.24 + 0.015 * i : 0.33;
        box(0, thick * 0.35, i * 0.15 - 0.9, w, thick * 0.35, 0.077, color);
        profile(
          0,
          0,
          i * 0.15 - 0.9,
          [
            [thick * 0.6, w, 0.11],
            [thick * 0.91, w, 0.094],
            [thick, w * 0.95, 0.071],
            [thick, 0, 0],
          ],
          i === 0 || i === 12 ? accent : color,
          12,
        );
      }
      if (bag) {
        profile(
          0,
          thick,
          0.72,
          [
            [0, 0.34, 0.24],
            [0.12, 0.32, 0.25],
            [0.13, 0.24, 0.2],
            [0.11, 0, 0],
          ],
          [color, accent, ink],
        );
        line(
          [
            [-0.22, thick, -0.83],
            [-0.37, thick, 0.71],
          ],
          0.017,
          ink,
        );
      } else for (const s of both) box(0, thick / 2, s * 0.55, 0.337, thick * 0.54, 0.028, rubber);
      break;
    }
    case "rechaud":
      profile(
        0,
        0,
        0,
        [
          [0, 0],
          [0, 0.022],
          [0.018, 0.022],
          [0.023, 0.012],
          [0.059, 0.012],
          [0.07, 0.035],
          [0.082, 0.035],
          [0.082, 0],
        ],
        [ink, orange, rubber, steel, rubber, steel, ink],
      );
      for (const [x, z] of ellipse(variant === "trek" ? 4 : 3, (u, v) => [u, v]))
        line(
          [
            [0, 0.03, 0],
            [0.063 * x, 0.043, 0.063 * z],
            [0.073 * x, 0.102, 0.073 * z],
            [0.041 * x, 0.102, 0.041 * z],
          ],
          0.005,
          steel,
        );
      rod([0, 0.035, 0], [0.06, 0.035, 0], 0.007, orange);
      break;
    case "gaz": {
      const h = large ? 0.074 : 0.047;
      profile(
        0,
        0,
        0,
        [
          [0, 0],
          [0, 0.055],
          [0.006, 0.055],
          [0.007, 0.053],
          [h * 0.67, 0.053],
          [h * 0.79, 0.053],
          [h, 0.052],
          [h + 0.012, 0.042],
          [h + 0.022, 0.016],
          [h + 0.03, 0.016],
          [h + 0.03, 0],
        ],
        [ink, steel, ink, color, snow, color, color, steel, ink, steel],
        24,
      );
      break;
    }
    case "ration": {
      const soup = variant === "soupe";
      const coffee = variant === "cafe";
      const tint = soup ? orange : coffee ? "#864739" : "#438668";
      const h = soup ? 0.145 : coffee ? 0.16 : 0.18;
      profile(0, 0, 0, [[0,0],[0,0.076,0.026],[h*0.68,0.079,0.019],[h,0.079,0.003],[h,0]], tint);
      box(0,h,0,0.08,0.007,0.004,ink);
      box(0,h*0.66,0.02,0.051,0.019,0.003,snow);
      box(0,h*0.69,0.024,0.038,0.004,0.001,ink);
      box(0,h*0.60,0.024,0.026,0.002,0.001,tint);
      if (coffee) {
        box(0.026,0.044,0.027,0.012,0.011,0.004,snow);
        box(0,0.044,0.028,0.023,0.017,0.005,snow);
        for (const x of [-0.01,0.01]) box(x,0.071,0.026,0.003,0.006,0.002,orange);
      } else {
        profile(0,0.031,0.024,[[0,0.023,0.007],[0.026,0.042,0.009],[0.026,0]],snow);
      }
      break;
    }
    case "allumettes":
      box(0, 0, 0, 0.045, 0.014, 0.027, snow);
      box(-0.015, 0, 0, 0.033, 0.016, 0.028, color);
      box(-0.015, 0, 0.028, 0.03, 0.011, 0.001, "#693d33");
      for (let i = 0; i < 7; i++) {
        const z = 0.0065 * (i - 3);
        box(0.028, 0.015, z, 0.012, 0.002, 0.002, "#ffdfaa");
        box(0.041, 0.015, z, 0.004, 0.003, 0.003, red);
      }
      break;
    case "briquet":
      box(0, 0, 0, 0.015, 0.034, 0.008, color);
      box(0.005, 0.043, 0, 0.01, 0.01, 0.008, steel);
      box(-0.011, 0.038, 0, 0.006, 0.003, 0.008, red);
      rod([-0.005, 0.048, -0.008], [-0.005, 0.048, 0.008], 0.006, ink);
      break;
    case "lanterne": {
      const h = large ? 0.115 : 0.071;
      profile(
        0,
        0,
        0,
        [
          [0, 0],
          [0, 0.044],
          [0.022, 0.044],
          [0.027, 0.035],
          [h, 0.035],
          [h, 0.048],
          [h + 0.018, 0.04],
          [h + 0.023, 0],
        ],
        [rubber, color, ink, "#fff4bf", rubber, color, ink],
      );
      loop(0, h + 0.023, 0, 0.036, 0.046, 0.003, steel);
      for (const [x, z] of ellipse(5, (u, v) => [u * 0.037, v * 0.037])) rod([x, 0.02, z], [x, h, z], 0.002, rubber);
      break;
    }
  }
}

function meal({ profile, box, rod, line }, id, color) {
  const soup = id === "soupe",
    breakfast = id === "petit-dejeuner",
    menu = id === "menu-montagnard";
  const w = soup ? 0.08 : 0.124,
    h = soup ? 0.072 : 0.031;
  profile(
    0,
    0,
    0,
    [
      [0, 0],
      [0, w * 0.57],
      [h, w],
      [h, w * 0.93],
      [h * 0.77, w * 0.87],
      [h * 0.77, 0],
    ],
    [steel, color, snow, snow, soup ? orange : breakfast ? "#dfbc81" : "#ffd06e"],
    24,
  );
  for (let i = 0; i < 19; i++) {
    const r = w * (0.14 + (0.63 * i) / 19);
    box(
      r * Math.cos(i * 2.4),
      h * 0.8,
      r * Math.sin(i * 2.4),
      0.009,
      i % 3 ? 0.008 : 0.012,
      0.007,
      (breakfast ? [red, "#644378", snow] : ["#90ba4f", orange, "#b75129"])[i % 3],
    );
  }
  rod([w * 1.24, 0, -0.09], [w * 1.24, 0.004, 0.08], 0.005, steel);
  profile(
    w * 1.24,
    0.003,
    -0.08,
    [
      [0, 0],
      [0.012, 0.018, 0.026],
      [0.01, 0, 0],
    ],
    steel,
  );
  if (menu || breakfast) {
    profile(
      -0.157,
      0,
      -0.051,
      [
        [0, 0],
        [0, 0.032],
        [0.086, 0.04],
        [0.086, 0.036],
        [0.08, 0.036],
        [0.08, 0],
      ],
      [steel, snow, color, snow, "#743e26"],
    );
    const arc = ellipse(18, (x, y) => [-0.192 + x * 0.023, 0.045 + y * 0.027, -0.051]);
    line([...arc, arc[0]], 0.005, snow);
  }
}

function handheld({ box, profile, rod, line }, item, color, accent) {
  const { id, kind } = item;
  const x = 0.24,
    y = 0.81,
    z = 0.115;
  if (kind === "battery") {
    if (id === "piles-aaa") {
      for (let i = -1; i <= 1; i++)
        profile(
          x + i * 0.013,
          y,
          z,
          [
            [0, 0],
            [0, 0.0055],
            [0.032, 0.0055],
            [0.042, 0.0055],
            [0.043, 0.003],
            [0.045, 0.003],
            [0.045, 0],
          ],
          [steel, ink, orange, steel, steel, steel],
        );
    } else {
      box(x, y, z, 0.036, 0.021, 0.012, rubber);
      for (let i = -1; i <= 1; i++) box(x + i * 0.012, y + 0.022, z, 0.003, 0.001, 0.005, gold);
      box(x, y, z + 0.013, 0.024, 0.01, 0.001, color);
      box(x, y, z + 0.015, 0.014, 0.003, 0.001, snow);
    }
    return;
  }
  if (kind === "care") {
    if (id === "creme" || id === "electrolytes") {
      const w = id === "creme" ? 0.032 : 0.014;
      profile(
        x,
        y,
        z,
        [
          [0, 0],
          [0, 0.016],
          [0.02, 0.016],
          [0.021, 0.014],
          [0.04, w],
          [0.067, w],
          [0.096, w],
          [0.116, w, id === "creme" ? 0.003 : w],
          [0.116, 0],
        ],
        [ink, accent, ink, snow, color, snow, color, ink],
      );
    } else if (id === "pansement") {
      box(x, y, z, 0.05, 0.015, 0.002, "#eead78");
      box(x, y, z + 0.002, 0.015, 0.013, 0.001, snow);
      for (const s of both)
        for (let i = 0; i < 4; i++)
          for (const t of both)
            box(x + s * (0.022 + i * 0.007), y + t * 0.005, z + 0.002, 0.0014, 0.0014, 0.0005, "#a76647");
    } else if (id === "couverture") {
      for (let i = 0; i < 6; i++) box(x, y + i * 0.006, z, 0.08 - i * 0.002, 0.003, 0.05, i % 2 ? gold : steel);
      box(x, y + 0.015, z, 0.019, 0.02, 0.052, orange);
      for (const [w, d] of [
        [0.013, 0.004],
        [0.004, 0.013],
      ])
        box(x, y + 0.036, z, w, 0.001, d, snow);
    } else {
      box(x, y, z, 0.073, 0.047, 0.027, red);
      box(x, y, z, 0.074, 0.048, 0.004, ink);
      for (const [w, h] of [
        [0.025, 0.008],
        [0.008, 0.025],
      ])
        box(x, y, z + 0.028, w, h, 0.001, snow);
      line(
        [
          [x - 0.021, y + 0.047, z],
          [x - 0.019, y + 0.061, z],
          [x + 0.019, y + 0.061, z],
          [x + 0.021, y + 0.047, z],
        ],
        0.004,
        ink,
      );
    }
    return;
  }
  const spec = product(id);
  const form = spec?.alimentation?.forme;
  const bar = form === "barre",
    cap = form === "puree" || id.includes("sis-go");
  const large = spec?.masse_g >= 55;
  const w = bar ? (large ? .069 : .05) : form === "boisson" ? .049 : cap ? .039 : .034;
  const h = bar ? (large ? .026 : .021) : large ? .071 : .06;
  if (cap) {
    // A filled pouch narrows at its screw neck, leaving the spout exposed.
    profile(x, y, z, [[-h, 0], [-h, w, .004], [-h * .72, w, .012],
      [h * .54, w, .012], [h * .84, w * .76, .009], [h, .012, .008], [h, 0]], color, 12);
  } else {
    box(x, y, z, w, h, 0.012, color);
  }
  for (const s of both) {
    if (cap && s > 0) continue;
    box(x + (bar ? s * w : 0), y + (bar ? 0 : s * h), z, bar ? 0.008 : w, bar ? h : 0.006, 0.004, accent);
    box(x, y + s * h * 0.66, z + 0.012, w * 0.94, h * 0.045, 0.001, snow);
  }
  // Folded crimp seals and a small mountain emblem on the wrapper.
  for (const side of both)
    for (let i = -4; i <= 4; i++) {
      if (cap && side > 0) continue;
      const dx = bar ? side * w : (i * w) / 5,
        dy = bar ? (i * h) / 5 : side * h;
      box(x + dx, y + dy, z + 0.004, bar ? 0.008 : 0.001, bar ? 0.001 : 0.006, 0.0007, rubber);
    }
  const front = z + 0.013;
  line(
    [
      [x - 0.017, y - 0.008, front],
      [x - 0.006, y + 0.01, front],
      [x + 0.006, y - 0.008, front],
    ],
    0.002,
    snow,
  );
  line(
    [
      [x + 0.001, y - 0.001, front],
      [x + 0.007, y + 0.006, front],
      [x + 0.016, y - 0.008, front],
    ],
    0.002,
    snow,
  );
  rod([x + 0.013, y + 0.011, front], [x + 0.013, y + 0.011, front + 0.001], 0.003, gold, 10);
  if (cap)
    profile(
      x,
      y + h,
      z,
      [
        [0, 0.011],
        [0.012, 0.011],
        [0.012, 0.015],
        [0.027, 0.015],
        [0.027, 0],
      ],
      [snow, ink, accent, accent],
    );
}

const colorsById = {
  "salomon-speedcross-6": "#3886d1",
  "salomon-s-lab-pulsar-4": red,
  "chaussures-roche": "#d9923d",
  "chaussures-sentier": "#309b92",
  "decathlon-pate-fruits-citron-45": gold,
  "decathlon-pate-fruits-agrumes": orange,
  "decathlon-pate-fruits-bio-fraise": red,
  "decathlon-pate-fruits-poire": "#99c449",
  "decathlon-pate-amande-banane": "#eda934",
  "decathlon-pate-amande-nature": "#bf8359",
  "decathlon-energy-gel-plus-citron": "#ccd654",
  "decathlon-energy-gel-fruits-rouges": "#c33964",
  "decathlon-iso-plus-orange": orange,
  "decathlon-iso-plus-neutre": "#5bb7d5",
  "maurten-gel-100": rubber,
  "maurten-gel-160": "#7896aa",
  "maurten-gel-100-caf-100": "#815c4c",
  "tente-trek": "#009f9b",
  "tente-altitude": orange,
  "quechua-ecozen-500-800": "#33ae9e",
  "kiprun-run-900-pluie-h": "#1498a9",
  "kiprun-run-rain-900-f": "#b44b98",
  "arcteryx-beta-sl-jacket-homme": "#f2a223",
  "overstims-gel-antioxydant": "#6157b9",
  "corde-legere": "#4eacea",
  "salomon-adv-skin-5": "#2b8ab4",
};
const palette = ["#2aafc9", "#f58036", "#4779bb", "#d2c344", "#c25168", "#52997e", "#e74327", "#e5eee7", "#526389"];

// Full-size layers and shelters are folded or rolled before going in a pack.
function folded({ box, line, rod, profile }, item, color, trim, accent) {
  const { kind, id } = item;
  if (kind === "camp") {
    const [type, variant] = id.split("-");
    const r = { tente: .085, tarp: .049, matelas: .069, duvet: .105 }[type];
    if (!r) return false;
    const h = ["altitude", "montagne", "mousse", "rando"].includes(variant) ? .22 : .16;
    rod([-h, 0, 0], [h, 0, 0], r, color, 12);
    for (const s of both) {
      rod([s * h * .65, 0, 0], [s * h * .65 + .018, 0, 0], r + .003, ink, 12);
      box(s * h * .65 + .009, 0, r, .014, .016, .006, steel);
    }
    box(0, .003, r, .039, .017, .002, accent);
    if (type === "matelas") {
      for (const scale of [.79, .52, .26])
        rod([h, 0, 0], [h + .004, 0, 0], r * scale, scale === .52 ? color : trim);
    }
    return true;
  }
  if (!["jacket", "middle", "top", "shorts"].includes(kind)) return false;
  const h = kind === "shorts" ? .066 : .094;
  const d = kind === "middle" ? .057 : kind === "jacket" ? .04 : .024;
  for (const s of both) {
    box(0, 0, s * d / 2, .106, h, d * .48, color);
    rod([-.095, s * h, 0], [.095, s * h, 0], d, color, 10);
  }
  if (kind === "shorts") {
    box(0, h, 0, .107, .019, d + .003, ink);
    for (const s of both) rod([0, h, d + .005], [s * .018, h - .034, d + .005], .002, snow);
  } else {
    profile(0, h, 0, [[0, .049, d], [.019, .042, d], [.019, .033, d * .7], [0, .033, d * .7]], trim);
    if (kind !== "top") {
      box(0, 0, d, .003, h, .002, trim);
      box(0, h - .011, d + .003, .005, .012, .003, steel);
      for (const s of both) line([[s * .075, -.068, d], [s * .093, -.018, d]], .003, accent);
    }
    if (kind === "jacket") rod([-.082, h, -d], [.082, h, -d], .043, color);
  }
  box(-.054, .034, d, .017, .005, .002, accent);
  return true;
}

function paraglider({ loft, rod, body }) {
  // A miniature for the turntable. Each cell bulges between two seams.
  const section = (t, bulge) => {
    const x = .58 * Math.sin(t * 1.24);
    const y = .56 * Math.cos(t * 1.24);
    const chord = .28 - .19 * t * t;
    return [[-.45, 0], [.05, .13], [.42, .1], [.55, .02], [.5, -.055], [.08, -.04]]
      .map(([z, h]) => [x, y + chord * (h + Math.sign(h) * bulge), z * chord - .12 * t * t]);
  };
  for (const side of both) {
    const riser = [side * .055, -.11, 0];
    for (let i = 0; i < 12; i++) {
      const a = section(side * i / 12, 0);
      const b = section(side * (i + .5) / 12, .028);
      const c = section(side * (i + 1) / 12, 0);
      loft([a, b, c], i < 8 ? orange : i === 8 ? snow : "#126478");
      if (i % 3 === 1) rod(riser, a[5], .004, ink, 5);
    }
    rod(riser, [side * .04, -.21, 0], .009, ink);
  }
  body(0, -.26, 0, .068, .135, .068, ink, 0, -.04);
  body(0, -.24, .04, .063, .035, .043, orange);
}

export function addGear(g, item, worn) {
  const { profile, body, box, line, rod, loop } = g;
  const id = item.id || "";
  const seed = Array.from(id).reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) >>> 0, 3);
  const color = colorsById[id] || palette[seed % palette.length];
  const trim = seed % 2 ? ink : snow;
  const accent =
    id === "salomon-speedcross-6" ? orange : [gold, blue, orange, "#89ddaa", "#c6e556", red, snow][(seed >>> 8) % 7];
  const spec = product(id);
  const capacity = item.capacityMl ?? spec?.hydratation?.volume_ml ?? 0;
  const back = item.slot === "strap";
  if (item.folded && folded(g, item, color, trim, accent)) return;
  switch (item.kind) {
    case "shorts": {
      const quilted = id === "short-thermique";
      const hem = quilted ? 0.59 : id === "short-double" ? 0.64 : 0.69;
      for (const side of both) {
        const x = side * 0.105;
        profile(x, hem, 0, [
          [0, 0.113, 0.112], [0.015, 0.114, 0.114], [0.82 - hem, 0.109, 0.124],
          [0.90 - hem, 0.097, 0.132, -side * 0.009],
        ], [ink, color, color]);
        if (quilted) for (const y of [0.65, 0.71, 0.77])
          profile(x, y, 0, [[0, 0.115, 0.124], [0.006, 0.115, 0.124]], ink);
        if (id === "short-double")
          profile(x, hem - 0.035, 0, [[0, 0.098, 0.102], [0.05, 0.105, 0.108]], ink);
      }
      profile(0, 0.805, 0, [
        [0, 0.209, 0.126], [0.074, 0.213, 0.146], [0.128, 0.20, 0.14],
        [0.135, 0.20, 0.14], [0.169, 0.198, 0.136],
      ], [color, color, accent, ink]);
      for (const side of both) rod([0, 0.945, 0.141], [0.027 * side, 0.897, 0.15], 0.004, snow);
      box(0.13, hem + 0.045, 0.118, 0.026, 0.005, 0.002, snow);
      break;
    }
    case "top":
    case "jacket":
    case "middle": {
      const layer = { top: 0, middle: 0.011, jacket: 0.021 }[item.kind],
        long = item.kind !== "top" || spec?.vetement?.type_iso9920 === "maillot_long";
      profile(
        0,
        0.933,
        0,
        [
          [0, 0.165 + layer, 0.107 + layer],
          [0.12, 0.154 + layer, 0.111 + layer],
          [0.365, 0.197 + layer, 0.13 + layer],
          [0.468, 0.219 + layer, 0.125 + layer],
          [0.515, 0.076, 0.085],
        ],
        color,
      );
      if (item.kind !== "top") {
        const zip = id.includes("demi-zip") ? 1.24 : 0.946;
        line(
          [
            [0, zip, 0.12 + layer],
            [0, 1.31, 0.134 + layer],
            [0, 1.4, 0.129 + layer],
            [0, 1.453, 0.087],
          ],
          0.004,
          trim,
        );
        for (const s of both)
          line(
            [
              [s * 0.095, 1.04, 0.098 + layer],
              [s * 0.13, 1.16, 0.083 + layer],
            ],
            0.006,
            accent,
          );
      }
      profile(
        0,
        1.443,
        0,
        [
          [0, 0.093, 0.089],
          [0.021, 0.084, 0.081],
          [0.021, 0.067, 0.067],
          [0, 0.064, 0.064],
        ],
        trim,
      );
      box(-0.102, 1.312, 0.114 + layer, 0.024, 0.007, 0.004, accent);
      if (spec?.vetement?.couche === "isolante")
        for (let i = 0; i < 6; i++) {
          const r = 0.16 + layer + 0.006 * i;
          profile(
            0,
            0.958 + i * 0.065,
            0,
            [
              [0, r, 0.12 + layer],
              [0.03, r + 0.009, 0.128 + layer],
              [0.06, r, 0.12 + layer],
            ],
            color,
          );
        }
      for (const side of both) {
        body(0.215 * side, long ? 0.901 : 1.216, 0, 0.067, 0.219 + (long ? 0.31 : 0), 0.078, color, -0.023 * side);
        body(0.214 * side, long ? 0.9 : 1.212, 0, 0.069, 0.024, 0.077, trim);
      }
      if (item.kind === "jacket") body(0, 1.263, -0.119, 0.155, 0.209, 0.081, color);
      break;
    }
    case "bag": {
      const belt = capacity === 2000;
      const h = 0.34 + Math.min(0.33, capacity / 158000);
      if (belt) {
        profile(
          0,
          0.96,
          0,
          [
            [0, 0.173, 0.1],
            [0, 0.19, 0.123],
            [0.064, 0.19, 0.123],
            [0.064, 0.17, 0.1],
            [0, 0.173, 0.1],
          ],
          ink,
        );
        body(0, 0.94, -0.117, 0.161, 0.116, 0.068, color);
        box(0, 1.012, -0.18, 0.098, 0.005, 0.004, accent);
        box(0, 0.994, 0.125, 0.03, 0.026, 0.009, steel);
        break;
      }
      body(0, 0.974, -0.171, 0.184, h, 0.127, color);
      body(0, 0.994, -0.268, 0.141, h * 0.61, 0.05, trim);
      for (const side of both) {
        line(
          [
            [side * 0.11, 1.01, -0.309],
            [-side * 0.11, 0.99 + h * 0.56, -0.309],
          ],
          0.009,
          accent,
        );
        body(side * 0.156, 0.99, -0.17, 0.048, 0.18, 0.084, rubber);
        line(
          [
            [side * 0.134, 1.06, 0.093],
            [side * 0.147, 0.99, -0.133],
          ],
          0.02,
          ink,
        );
        line(
          [
            [side * 0.128, 1.41, 0.103],
            [side * 0.125, 1.45, -0.03],
            [side * 0.125, 1.19, -0.125],
          ],
          0.027,
          ink,
        );
      }
      body(0, 0.954 + h, -0.201, 0.18, 0.073, 0.128, ink);
      for (const side of both) {
        body(0.141 * side, 0.97, 0.094, 0.035, 0.473, 0.042, ink);
        body(0.128 * side, 1.115, 0.115, 0.049, 0.156, 0.036, color);
      }
      break;
    }
    case "climbingShoes":
    case "shoes":
      for (const s of worn ? both : [0]) {
        shoe(g, 0.102 * s, id, color, accent);
        if (id === "bottes-alpines")
          profile(.102*s, .08, -.018, [[0,.066,.081],[.072,.062,.065],[.09,.065,.067]], [color,orange]);
      }
      break;
    case "crampons":
      for (const s of worn ? both : [0]) {
        const x = s * 0.102;
        box(x, -0.023, 0.03, 0.015, 0.005, 0.102, steel);
        for (const [z, w, d] of [
          [-0.052, 0.052, 0.055],
          [0.119, 0.064, 0.076],
        ]) {
          box(x, -0.024, z, w, 0.005, d, steel);
          box(x, -0.031, z, w * 0.74, 0.004, d * 0.79, color);
          for (const side of both) {
            for (const i of [-1, 0, 1]) {
              const px = x + side * w * 0.91,
                pz = z + d * i * 0.84;
              rod([px, -0.024, pz], [px, -0.062, pz + i * 0.015], 0.012, steel, 4, 0.001);
            }
            line(
              [
                [x + side * w, -0.024, z - d * 0.66],
                [x + side * w, 0.026, z],
                [x, 0.067, z + 0.009],
              ],
              0.009,
              accent,
            );
          }
        }
        for (const side of both)
          rod([x + side * 0.042, -0.024, 0.168], [x + side * 0.044, -0.043, 0.234], 0.014, steel, 4, 0);
      }
      break;
    case "bottle": {
      const x = item.slot === "hand" ? 0.249 : 0.115,
        y = item.slot === "hand" ? 0.771 : 1.101,
        z = item.slot === "hand" ? 0.093 : 0.143;
      const type = spec?.hydratation?.type;
      if (type === "poche") {
        const h = capacity / 9500 + 0.12;
        profile(
          0,
          1,
          -0.19,
          [
            [0, 0, 0],
            [0.033, 0.102, 0.032],
            [h, 0.099, 0.026],
            [h + 0.02, 0, 0],
          ],
          blue,
        );
        box(0, 1 + h, -0.19, 0.117, 0.013, 0.032, color);
        line(
          [
            [0, 1.05, -0.16],
            [0.12, 1.02, -0.16],
            [0.178, 1.07, -0.16],
            [0.178, 1 + h, -0.16],
            [0.134, 1.07 + h, -0.16],
            [0.037, 1.07 + h, -0.16],
          ],
          0.007,
          steel,
        );
        box(0.026, 1.07 + h, -0.16, 0.022, 0.012, 0.012, ink);
        break;
      }
      const h = 0.14 + 0.102 * Math.min(1.3, capacity / 500);
      if (type === "bouteille") {
        profile(
          x,
          y,
          z,
          [
            [0, 0],
            [0, 0.039],
            [h * 0.71, 0.039],
            [h * 0.82, 0.028],
            [h * 0.93, 0.028],
            [h * 0.93, 0.032],
            [h, 0.032],
            [h, 0],
          ],
          [ink, color, color, steel, rubber, accent, accent],
        );
        loop(x, y + h + 0.009, z, 0.015, 0.021, 0.004, ink);
        break;
      }
      if (type === "flasque_filtrante") {
        profile(
          x,
          y + h * 0.88 + 0.044,
          z,
          [
            [0, 0.017],
            [0.044, 0.017],
            [0.06, 0.011],
            [0.06, 0],
          ],
          [snow, accent, accent],
        );
      }
      // A shared profile keeps the fabric, marking and neck flush.
      const lid = id.includes("42") ? orange : color;
      profile(
        x,
        y,
        z,
        [
          [0, 0, 0],
          [0.025 * h, 0.029, 0.027],
          [0.15 * h, 0.04, 0.036],
          [0.49 * h, 0.041, 0.039],
          [0.535 * h, 0.041, 0.039],
          [0.83 * h, 0.037, 0.036],
          [0.88 * h, 0.034, 0.033],
          [0.88 * h, 0.038, 0.038],
          [0.88 * h + 0.018, 0.038, 0.038],
          [0.88 * h + 0.024, 0.03, 0.03],
          [0.88 * h + 0.025, 0.022, 0.022],
          [0.88 * h + 0.045, 0.022, 0.022],
          [0.88 * h + 0.049, 0.017, 0.017],
          [0.88 * h + 0.049, 0, 0],
        ],
        [blue, blue, blue, snow, blue, blue, ink, ink, ink, ink, lid, lid, lid],
      );
      break;
    }
    case "helmet":
      profile(0, 1.67, 0, [[0, .13, .15], [.018, .132, .15], [.083, .115, .127], [.119, .073, .082], [.135, 0, 0]], [ink, color, color, color]);
      for (const s of both) {
        line([[s * .12, 1.68, -.055], [s * .081, 1.54, .06], [0, 1.505, .087]], .008, ink);
        for (const z of [-.045, .032]) body(s * .111, 1.744, z, .01, .014, .03, rubber);
      }
      break;
    case "alpine":
      if (id === "parapente-montagne") {
        paraglider(g);
        break;
      }
      for (const side of both) {
        const x = side * .04;
        if (id === "broches-glace") {
          loop(x, .09, 0, .023, .025, .006, orange);
          rod([x, -.1, 0], [x, .07, 0], .013, steel);
          for (let i = 0; i < 7; i++)
            rod([x, -.1 + i*.015, 0], [x, -.095 + i*.015, 0], .016, ink);
        } else if (id === "sonde-neige") {
          for (const u of [0, .018]) {
            rod([x/2 + u, -.2, 0], [x/2 + u, .2, 0], .007, gold);
            for (const y of [-.14, -.04, .06, .16])
              rod([x/2 + u, y, 0], [x/2 + u, y+.014, 0], .008, ink);
          }
        } else if (id === "kit-mouflage") {
          loop(x, .015, 0, .028, .064, .006, steel);
          body(x, -.035, 0, .05, .06, .028, orange);
          rod([x, -.035, -.02], [x, -.035, .02], .012, ink);
        } else if (id === "raquettes-neige") {
          loop(3*x, 0, 0, .096, .29, .012, orange);
          body(3*x, 0, 0, .155, .43, .012, ink);
          for (const y of [-.04, .06]) box(3*x, y, .018, .065, .018, .015, steel);
        } else if (id === "guetres-neige") {
          profile(1.7*x, 0, 0, [[-.13,.063,.078],[-.09,.05,.052],[.12,.06,.06],[.14,.06,.06]], [ink,color,orange]);
          rod([1.7*x, -.09, .052], [1.7*x,.12,.06], .004, ink);
        }
      }
      break;
    case "carabiners":
      for (const s of both) {
        const x = .039 * s;
        loop(x, 0, 0, .028, .054, .006, steel);
        rod([x + .027, -.015, 0], [x + .027, .012, 0], .009, gold);
      }
      break;
    case "quickdraws":
      for (const x of [-.067, 0, .067]) {
        loop(x, .09, 0, .026, .047, .006, steel);
        loop(x, -.09, 0, .026, .047, .006, color);
        box(x, 0, 0, .014, .064, .006, ink);
        box(x, 0, .006, .009, .049, .002, accent);
      }
      break;
    case "descender":
      loop(0, -.025, 0, .029, .041, .003, steel);
      for (const x of [-.018, .018]) {
        loop(x, .028, .009, .015, .023, .008, color);
        rod([x, .003, -.012], [x, .003, .022], .008, ink);
      }
      break;
    case "lanyard":
      for (const s of both) {
        loop(s * .092, .15, 0, .026, .047, .007, steel);
        line([[s * .092, .103, 0], [s * .058, .042, 0], [s * .048, .014, 0], [0, -.07, 0]], .01, accent);
      }
      box(0, -.12, 0, .042, .068, .024, color);
      loop(0, -.206, 0, .02, .032, .005, ink);
      break;
    case "harness":
      profile(
        0,
        0.92,
        0,
        [
          [0, 0.204, 0.141],
          [0, 0.216, 0.15],
          [0.076, 0.216, 0.15],
          [0.076, 0.204, 0.141],
          [0, 0.204, 0.141],
        ],
        [ink, color, accent, ink],
      );
      for (const s of both)
        line(
          [
            [0, 0.947, 0.15],
            [s * 0.124, 0.789, 0.109],
            [s * 0.2, 0.925, 0],
          ],
          0.014,
          accent,
        );
      for (const side of both)
        profile(
          side * 0.104,
          0.752,
          0,
          [
            [0, 0.097],
            [0, 0.108],
            [0.05, 0.108],
            [0.05, 0.097],
            [0, 0.097],
          ],
          [ink, rubber, color, ink],
        );
      body(0, 0.88, 0.15, 0.035, 0.097, 0.015, steel);
      break;
    case "poles":
    case "axe":
      for (const side of item.kind === "poles" ? both : [1]) {
        const x = side * (worn ? (back ? 0.173 : 0.254) : 0.105),
          z = back ? -0.269 : 0.101,
          y = back ? 0.53 : 0;
        const h = (spec?.alpinisme?.longueur_cm || (item.kind === "axe" ? 57 : 110)) / 100;
        const base = y + (worn && !back ? 0.94 - h : 0);
        rod([x, base, z], [x, base + h, z], 0.012, color, 12, 0.016);
        rod([x, base, z], [x, base - 0.037, z], 0.011, steel, 6, 0.002);
        for (let i = 0; i < 3; i++)
          rod([x, base + h * 0.57 + i * 0.023, z], [x, base + h * 0.57 + i * 0.023 + 0.013, z], 0.015, accent);
        if (item.kind === "axe") {
          rod([x, base + 0.03, z], [x, base + 0.19, z], 0.016, rubber);
          const top = base + h;
          line(
            [
              [x - 0.14, top - 0.054, z],
              [x - 0.073, top, z],
              [x + 0.086, top, z],
            ],
            0.015,
            steel,
          );
          rod([x + 0.034, top, z], [x + 0.107, top + 0.013, z], 0.014, steel, 5, 0.032);
          loop(x, top - 0.075, z, 0.04, 0.069, 0.005, accent);
        } else {
          rod([x, base + h - 0.19, z], [x, base + h, z], 0.022, rubber);
          rod([x, base + 0.04, z], [x, base + 0.052, z], 0.035, ink);
          loop(x + side * 0.043, base + h - 0.091, z, 0.044, 0.095, 0.01, accent);
        }
      }
      break;
    case "climbingRope":
    case "rope":
      if (worn && item.slot === "hand") {
        for (let i = 0; i < 6; i++)
          loop(0.295, 0.675, 0.115 + i * 0.014, 0.094, 0.164, 0.01, i % 2 ? color : accent);
        box(0.295, 0.675, 0.15, 0.21, 0.045, 0.096, color);
        break;
      }
      for (let i = 0; i < 6; i++)
        loop(0, 1.16, -0.28 - i * 0.016, 0.123 + i * 0.005, 0.188, 0.012, i % 2 ? color : accent);
      for (let i = -2; i <= 2; i++) box(0, 1.16 + i * 0.017, -0.32, 0.169, 0.009, 0.058, i % 2 ? color : accent);
      break;
    case "chart":
      for (let i = -1; i <= 1; i++) {
        const x = i * .061, z = .15 + Math.abs(i) * .007;
        box(x, 1.08, z, .061, .148, .009, i ? "#dfd9b8" : "#f4edce");
        for (let j = 0; j < 5; j++)
          rod([x - .029, 1.03 + j * .025, z + .006], [x + .029, 1.018 + j * .025, z + .006], .002, "#79a18b");
        rod([x - .029, 1.08 - i * .018, z + .008], [x + .029, 1.062 - i * .018, z + .008], .004, color);
        box(x, 1.139, z + .006, .06, .016, .006, color);
      }
      break;
    case "watch":
    case "gps": {
      const watch = item.kind === "watch";
      const x = watch ? -.24 : .105, y = watch ? .895 : 1.18, z = watch ? .04 : .17;
      if (watch) box(x, y, z, .036, .165, .016, rubber);
      else rod([x + .021,y + .04,z],[x + .021,y + .093,z], .009, rubber);
      box(x, y, z, .071, watch ? .07 : .126, .032, watch ? ink : orange);
      box(x, y, z + .017, .062, watch ? .061 : .111, .007, ink);
      box(x, y, z + .022, .051, watch ? .05 : .076, .004, "#376b73");
      rod([x - .018, y - .018, z + .025], [x + .004, y + .002, z + .025], .003, gold);
      rod([x + .004, y + .002, z + .025], [x - .005, y + .02, z + .025], .003, gold);
      box(x + .036, y + .009, z, .009, .014, .014, steel);
      break;
    }
    case "binoculars":
      for (const side of both) {
        const x = side * 0.035;
        const h = 0.1 + (item.zoom || 4) * 0.004;
        profile(
          x,
          1.08,
          0.157,
          [
            [0, 0],
            [0, 0.03],
            [0.008, 0.035],
            [0.023, 0.035],
            [h * 0.8, 0.033],
            [h * 0.88, 0.022],
            [h, 0.022],
            [h, 0.016],
            [h - 0.006, 0],
          ],
          [blue, steel, ink, rubber, color, ink, steel, blue],
        );
      }
      box(0, 1.158, 0.157, 0.035, 0.024, 0.024, color);
      rod([0, 1.18, 0.157], [0, 1.2, 0.157], 0.014, ink);
      break;
    case "lamp":
      profile(
        0,
        1.642,
        0,
        [
          [0, 0.116, 0.13],
          [0, 0.125, 0.138],
          [0.043, 0.125, 0.138],
          [0.043, 0.116, 0.13],
          [0, 0.116, 0.13],
        ],
        [ink, color, ink, rubber],
      );
      body(0, 1.638, 0.136, 0.047, 0.061, 0.033, ink);
      rod([0, 1.668, 0.165], [0, 1.668, 0.18], 0.025, steel, 16);
      rod([0, 1.668, 0.18], [0, 1.668, 0.183], 0.018, "#fff9c1", 16);
      break;
    case "meal":
      if (!worn) meal(g, id, color);
      break;
    case "camp":
      if (!worn) camp(g, id, color, accent);
      break;
    case "care":
    case "food":
    case "battery":
      handheld(g, item, color, accent);
      break;
  }
}

// The runner and inventory share one model per reference. Each face crosses
// the WASM boundary as three positions in metres and one exact 24-bit RGB.
// Only wardrobe changes request geometry. Pose updates move its grip joint.
const gripCache = new Map();
export function gripMesh(id, kind, capacityMl) {
  if (gripCache.has(id)) return gripCache.get(id);
  const faces = [];
  const zoom = kind === "binoculars" ? Number(id.split("-").at(-1)) : 0;
  addGear(geometry(faces), { id, kind, capacityMl, zoom, folded: true }, false);
  const lo = [Infinity, Infinity, Infinity], hi = lo.map(x => -x);
  for (const [a, b, c] of faces) {
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i], a[i], b[i], c[i]);
      hi[i] = Math.max(hi[i], a[i], b[i], c[i]);
    }
  }
  const span = hi.map((x, i) => x - lo[i]);
  const grip = lo.map((x, i) => x + span[i] / 2);
  // Grip the coil by its top and the ice axe under its head. Poles come
  // out as a collapsed pair, then the walking rig extends the shafts.
  if (kind === "rope" || kind === "climbingRope") grip[1] = hi[1] - .028;
  if (kind === "axe") grip[1] = hi[1] - .077;
  const scale = { gps: .66, watch: .55, harness: .74, lamp: .63, chart: .68 }[kind] ?? 1;
  const data = new Float32Array(faces.length * 10);
  let index = 0;
  for (const [a, b, c, hex] of faces) {
    if (a === b || b === c || a === c) continue;
    for (const p of [a, b, c]) {
      const x = p[0] - grip[0];
      data[index++] = kind === "poles" ? x - Math.sign(x) * .075 : x * scale;
      data[index++] = (p[1] - grip[1]) * (kind === "poles" ? .34 : scale);
      data[index++] = (p[2] - grip[2]) * scale;
    }
    data[index++] = parseInt(hex.slice(1), 16);
  }
  const mesh = data.subarray(0, index);
  if (gripCache.size >= 12) gripCache.delete(gripCache.keys().next().value);
  gripCache.set(id, mesh);
  return mesh;
}
