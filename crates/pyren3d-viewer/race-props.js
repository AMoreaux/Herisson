import { product, productName } from "./race-catalog.js";

// Personal receipts carry the copied name. Resolve it only against this
// bib's kit, keeping the catalogue IDs out of the broadcast scene.
function packed(plan, name) {
  for (const { id } of plan?.kit ?? []) {
    const item = product(id);
    if (item && productName(item) === name) return item;
  }
}

export function raceFlasks(plan) {
  if (!plan?.kit) return plan?.flasks ?? 0;
  // Match Outfit::water. The race plan counts all containers, including bladders.
  let count = 0;
  for (const { id, qty } of plan.kit) {
    if (product(id)?.hydratation?.volume_ml <= 800) count += qty;
  }
  return count;
}

export function raceFood(plan, name) {
  if (name === "Banane") return "banana";
  if (!plan?.kit) return name === "Barre" ? "bar" : name === "Compote" ? "puree" : "eat";
  const form = packed(plan, name)?.alimentation?.forme;
  return form === "barre" ? "bar" : form === "puree" ? "puree" : "eat";
}

export function raceLayer(plan, name) {
  if (plan?.kit ? packed(plan, name)?.vetement?.couche === "externe" : name === "Veste") return "jacket";
}
