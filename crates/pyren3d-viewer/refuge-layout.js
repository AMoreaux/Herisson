import { floorPlan } from "./refuge-path.js";

// [action, label, sign in Blender XYZ, approach in floor XY].
export const stations = [
  ["advice", "Gardien", [-3.1, 2.85, 1.94], [-3.1, 1.18]],
  ["shop", "Boutique", [-1.46, 2.37, 1.09], [-1.46, 1.18]],
  ["pack", "Équipement", [4.63, 3.32, 1.24], [4.63, 1.83]],
  ["map", "Carte", [2.44, 3.75, 1.18], [2.44, 2.32]],
  ["board", "Expéditions", [.53, 3.75, 2.22], [.53, 2.32]],
  ["kitchen", "Cuisine", [-4.77, 2.37, 1.09], [-4.77, 1.18]],
  ["dorm", "Dormir", [3.03, -2.72, 1.74], [3.03, -2.13]],
  ["bench", "Sieste", [-2.7, -2.94, 1.34], [-2.7, -2.13]],
  ["exit", "Sortir", [0, -3.69, 1.62], [0, -2.61]],
];

const hall = [
  [-6, 1.76, -.37, 4], [3.25, 2.47, 6, 4], // counter, equipment
  [-5.43, -1.86, -2.32, .55], [-6, -4, -1.35, -2.48], // guests, stove
];
export const floor = floorPlan([-5.54, -3.39, 5.54, 3.42], [
  ...hall, [2.32, -1.86, 5.43, .55], [1.36, -4, 6, -2.39],
]);

export const multiLevel = name => name === "hospice" || name === "renclusa";

// The stair is beside the hall, with the landing beyond it in plan. Every
// walkable XY has one height. Follow the pitch line, not all 17 nosings.
export function elevation([x,y]) {
  if (x >= 6) return 2.9;
  return y < -1.6 ? 2.9*Math.max(0, (x-1.6)/4.4) : 0;
}

const flat = { floor, stations, height: () => 0, visible: () => true };
export function layoutFor(house) {
  if (!multiLevel(house)) return flat;
  const spain = house === "renclusa";
  const walls = [
    [1.6,-1.66,6,-1.54], [5.94,-1.6,6.06,4],
    [7.94,-4,8.06,-2.4], [7.94,-.55,8.06,4],
    ...(spain ? [[1.67,-1.45,2.25,.81]] : []),
  ];
  const bounds = [spain ? -11.5 : -16.5, -3.39, 12.52, 3.42];
  const barriers = [
    ...hall,
    [-17,2.74,-5.76,4], [-9.67,-1.86,-6.55,.55], // buffet and Maïa
    [1.29,-2.12,6.33,-1.26], [5.55,-1.6,6.35,4], // handrail, dividing wall
    [7.62,-4,8.36,-2.07], [7.56,-.88,8.36,4], // open bedroom door
    [8.14,-4,13,-2.36], [6,3.06,10.52,4], [10.26,2.33,13,4],
    ...spain ? [[1.31,-1.78,2.92,1.13]] : [
      [5,-.62,6,2.47], // reading ledge
      [-13.46,-1.86,-10.34,.55], [-16.88,-1.86,-13.76,.55],
      [-8.11,.69,-7.19,1.61], [-14.51,.69,-13.59,1.61], // columns
    ],
  ];
  const sight = floorPlan(bounds,walls);
  return {
    floor: floorPlan(bounds,barriers), height: elevation, visible: sight.visible,
    stations: stations.map(s => s[0] === "dorm"
      ? ["dorm", "Dormir", [9.58,-2.89,4.64], [9.56,-1.78]] : s),
    bedroom: { point:[10,.18], yaw:-2.98, label:"Dortoir" },
    restaurant: { point:[-6.02,-2.56], yaw:-1.05, label:spain ? "Réfectoire" : "Restaurant" },
    // The localised alternatives open the same services as the hall.
    meal: spain
      ? { anchor:[-9,3.31,1.44], point:[-9,2.12] }
      : { anchor:[-10,3.31,1.4], point:[-10,2.12] },
    locker: spain && { anchor:[1.65,-.32,1.32], point:[.74,-.32] },
  };
}
