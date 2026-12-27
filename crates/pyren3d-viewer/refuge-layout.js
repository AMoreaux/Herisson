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

export const multiLevel = name => ["hospice","renclusa","llauset","portillon"].includes(name);
export const berthX = house => ({
  hospice:9.32, renclusa:9.32, llauset:11.32, portillon:9.32, venasque:8.77, maupas:8.76,
})[house] ?? 2.77;

// The stair is beside the hall, with the landing beyond it in plan. Every
// walkable XY has one height. Follow the pitch line, not all 17 nosings.
export function elevation([x,y]) {
  if (x >= 6) return 2.9;
  return y < -1.6 ? 2.9*Math.max(0, (x-1.6)/4.4) : 0;
}

function singleLevel(house) {
  const decks = house === "maupas";
  const bounds = [-5.54,-3.39,decks ? 14.43 : 11.5,3.39];
  const [low,high] = decks ? [.65,2.526] : [-2.4,-.55];
  const walls = [[5.94,-4,6.06,low],[5.94,high,6.06,4]];
  const obstacles = [
    ...hall, [2.32,-1.86,5.43,.55],
    [5.55,-4,6.45,decks ? .99 : -2.06], [5.55,decks ? 2.186 : -.89,6.45,4],
    ...decks ? [
      [6.36,-4,15,-1.39], // three sleeping platforms and aluminium ladders
      [1.78,-4,5.54,.55], [-5.44,-1.86,-1.78,.55], [-.36,3.22,3.43,4],
    ] : [
      [-1.25,-1.86,1.25,.55], // third row in the central refectory
      [7.28,-4,12,-2.35], [7.28,2.35,12,4], [6,-.78,7.66,4],
    ],
  ];
  const x = berthX(house);
  return {
    floor: floorPlan(bounds,obstacles), height: () => 0,
    night: ([x]) => x >= 6, visible:floorPlan(bounds,walls).visible,
    stations: stations.map(s => s[0] !== "dorm" ? s : (decks
      ? ["dorm","Dormir",[x,-1.97,1.62],[x,-.88]]
      : ["dorm","Dormir",[x,-2.76,1.74],[x,-1.78]])),
    bedroom: decks ? { point:[9.44,1.24], yaw:-3.03, label:"Dortoir" }
      : { point:[9.4,.16], yaw:-2.97, label:"Dortoir" },
    seat: decks ? [1.43,-.61] : [1.86,-.61],
  };
}

export function layoutFor(house) {
  if (house === "maupas" || house === "venasque") return singleLevel(house);
  if (!multiLevel(house)) return {floor,stations,height:()=>0,night:()=>false,visible:()=>true};
  const spanish = house === "renclusa" || house === "llauset";
  const library = house === "portillon";
  const bridge = house === "llauset";
  const hospice = house === "hospice";
  const door = bridge ? 10 : 8;
  const walls = [
    [1.6,-1.66,6,-1.54], [5.94,-1.6,6.06,4],
    [door-.06,-4,door+.06,-2.4], [door-.06,-.55,door+.06,4],
    ...spanish ? [[1.67,-1.45,2.25,.81]] : [],
    ...library ? [[-10.14,.11,-9.89,.35]] : [],
  ];
  const bounds = [hospice ? -16.5 : library ? -12.5 : -11.5, -3.39, door+4.52, 3.42];
  const barriers = [
    ...hall,
    [-17,2.74,-5.76,4], [-9.67,-1.86,-6.55,.55],
    [1.29,-2.12,6.33,-1.26], [5.55,-1.6,6.35,4],
    [door-.38,-4,door+.36,-2.07], [door-.44,-.88,door+.36,4],
    [door+.14,-4,door+5,-2.36],
    ...bridge ? [
      [6,.23,10.36,4], [10.36,3,11.33,4], [9.73,.01,11.36,1.74], [11.32,2.52,14.23,4], [13.55,1.31,15,4],
      [-6.52,-4,-5.45,-3.23],
    ] : [[6,3.06,10.52,4], [10.26,2.33,13,4]],
    ...spanish ? [[1.31,-1.78,2.92,1.13]] : [[5,-.62,6,2.47]],
    ...library ? [[-12.64,-1.86,-9.63,.69]] : [],
    ...hospice ? [
      [-13.46,-1.86,-10.34,.55], [-16.88,-1.86,-13.76,.55],
      [-8.11,.69,-7.19,1.61], [-14.51,.69,-13.59,1.61],
    ] : [],
  ];
  const x = berthX(house);
  const service = hospice ? -10 : -9;
  return {
    floor: floorPlan(bounds,barriers), height:elevation, night: at => elevation(at)>0,
    visible:floorPlan(bounds,walls).visible,
    stations: stations.map(s => s[0] === "dorm"
      ? ["dorm", "Dormir", [x+.26,-2.89,4.64], [x+.24,-1.78]] : s),
    bedroom: { point:[door+2,.18], yaw:-2.98, label:bridge ? "Chambre" : "Dortoir" },
    restaurant: library ? { point:[-8.52,1.08], yaw:-.24, label:"Bibliothèque" }
      : { point:[-6.02,-2.56], yaw:-1.05, label:hospice ? "Restaurant" : "Réfectoire" },
    seat: library ? [-8.86,-2.12] : [-9.98,-.61],
    meal: { anchor:[service,library ? 3.664 : 3.31,library ? 1.66 : 1.44], point:[service,2.12] },
    guide: library && { anchor:[-9.15,3.36,.98], point:[-9.15,2.21] },
    locker: spanish && { anchor:[1.65,-.32,1.32], point:[.74,-.32] },
  };
}
