// Orthographic Cycles renders. Tile order is shared with the atlas builder.
// Keep each family on a separate sheet so a jacket hides two downloads too.
export const garmentSheets = {
  top: [200, 624, [
    "kiprun-trail-run-500-h", "kiprun-run-900-longue-distance-h",
    "kiprun-run-100-t-shirt-h", "kiprun-run-900-merino-h",
    "icebreaker-merino-200-oasis-ls-crew-homme-m",
  ]],
  middle: [200, 624, [
    "patagonia-nano-puff-jacket-homme", "patagonia-r1-air-crew-homme",
    "arcteryx-atom-hoody-homme", "forclaz-mt100-synthetique-h",
    "quechua-mh100-zip-h", "quechua-mh100-demi-zip-h",
  ]],
  jacket: [200, 624, [
    "patagonia-houdini-homme", "arcteryx-beta-sl-jacket-homme",
    "kiprun-run-900-wind-h", "kiprun-coupe-vent-trail-f",
    "kiprun-run-100-vent-h", "kiprun-run-900-pluie-h", "kiprun-run-rain-900-f",
  ]],
  shorts: [612, 392, ["short-trail", "short-double", "short-thermique"]],
  shoes: [1264, 272, [
    "salomon-s-lab-pulsar-4", "salomon-speedcross-6", "chaussures-sentier",
    "chaussures-roche", "bottes-alpines",
  ]],
};

const tiles = new Map();
for (const [kind, [y, h, ids]] of Object.entries(garmentSheets)) {
  ids.forEach((id, i) => tiles.set(id, {
    kind, sx: i % 2 * 512, sy: Math.floor(i / 2) * h, x: 0, y, w: 512, h,
  }));
}

export function garmentLayer(id, female) {
  const tile = tiles.get(id);
  if (!tile) return null;
  return { ...tile, sheet: tile.kind + (female ? "-f" : "-m") };
}
