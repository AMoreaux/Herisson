// Local conditions at the climber's altitude. The weather icon describes
// the whole massif and can show snow while rain falls on this pitch.
const dry = { id: "dry", label: "Rocher sec", severity: 0 };
const damp = { id: "damp", label: "Rocher humide", severity: 0.35 };
const rain = { id: "rain", label: "Pluie", severity: 0.65 };
const downpour = { id: "downpour", label: "Rocher trempé", severity: 1 };
const snow = { id: "snow", label: "Neige fraîche", severity: 0.85 };
const snowfall = { id: "snowfall", label: "Chute de neige", severity: 1 };

export function wallSurface(weather) {
  if (weather?.snowing) return snowfall;
  if (weather?.precipMmH > 2.5) return downpour;
  if (weather?.precipMmH > 0) return rain;
  if (weather?.freshSnow) return snow;
  if (weather?.wet) return damp;
  return dry;
}

// Gameplay tuning. Deep, positive holds retain most of their grip.
const sensitivity = { bac: 0.10, pince: 0.32, plat: 0.42, reglette: 0.36 };

export function gripLoss(surface, hold) {
  return surface.severity * sensitivity[hold.kind];
}

export function slippery(surface, hold) {
  return surface.severity > 0 && sensitivity[hold.kind] > sensitivity.bac;
}
