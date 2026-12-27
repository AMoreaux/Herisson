import { requireThat } from "./session.mjs";

const food = new Set([
  "maurten-gel-100",
  "maurten-gel-160",
  "maurten-drink-mix-160",
  "sis-go-isotonic-energy-gel-60ml",
  "overstims-gel-antioxydant",
  "baouw-puree-energetique-mangue-passion-gingembre",
  "clif-bar-chocolate-chip",
  "decathlon-energy-gel-plus-citron",
  "decathlon-energy-gel-plus-fruits-rouges",
  "decathlon-pate-fruits-citron-45",
  "decathlon-pate-fruits-agrumes",
  "decathlon-pate-fruits-bio-fraise",
  "decathlon-pate-fruits-poire",
  "decathlon-pate-amande-banane",
  "decathlon-pate-amande-nature",
  "decathlon-iso-plus-orange",
  "decathlon-iso-plus-neutre",
  "maurten-gel-100-caf-100",
]);
const bottles = new Map(
  Object.entries({
    "salomon-soft-flask-250-28": 250,
    "salomon-soft-flask-500-42": 500,
    "hydrapak-softflask-speed-500": 500,
    "hydrapak-contour-2l": 2000,
    "katadyn-befree-0-6l": 600,
    "katadyn-befree-1-0l": 1000,
    "kiprun-flasque-running-500": 500,
    "forclaz-mt500-2l": 2000,
    "forclaz-mt500-3l": 3000,
    "quechua-ecozen-100-800": 800,
    "quechua-ecozen-500-800": 800,
  }),
);

export function supplyItem(kind, item) {
  return (kind === "water" && bottles.has(item)) ||
    (kind === "food" && food.has(item)) ||
    (kind === "rope" && item === "corde-30");
}

// Mirrors Holding::portions. The save counts all carried units, including
// those in secondary pockets. Only the primary slot can be a hand.
const foodStorage = new Set([
  "bag", "jacket", "coatleft", "coatright", "shortleft", "shortright", "shortback",
  "waist", "sideleft", "sideright", "rear",
]);
const powders = new Set(["maurten-drink-mix-160", "decathlon-iso-plus-orange", "decathlon-iso-plus-neutre"]);
function primaryQuantity(id, { carried, slot, extra = [] }) {
  requireThat(Number.isInteger(carried) && carried >= 0 && carried <= 50000 && Array.isArray(extra));
  if (!extra.length) return carried;
  // The catalogue uses a different berry gel ID than the legacy offer list.
  requireThat((food.has(id) || id === "decathlon-energy-gel-fruits-rouges") && !powders.has(id) &&
    (slot === "hand" || foodStorage.has(slot)));
  const seen = new Set([slot]);
  let quantity = carried;
  for (const part of extra) {
    requireThat(Array.isArray(part) && part.length === 2);
    const [pocket, count] = part;
    requireThat(foodStorage.has(pocket) && !seen.has(pocket) &&
      Number.isInteger(count) && count > 0 && count < quantity);
    seen.add(pocket);
    quantity -= count;
  }
  return quantity;
}

function transfer(pack, kind, item, receiving) {
  requireThat(typeof item === "string" && /^[a-z0-9-]+$/.test(item));
  const stock = pack.stock,
    current = stock[item];
  const direction = receiving ? 1 : -1;
  if (kind === "return" && pack.target) Object.assign(pack, { busy: 0, target: null });
  requireThat(!pack.busy && !pack.target, "Termine les gestes en cours.");
  if (kind === "water") {
    const ml = current?.water_ml + direction * 150;
    requireThat(
      current?.carried === 1 && Number.isInteger(current.water_ml) &&
        current.water_ml >= 0 && current.water_ml <= bottles.get(item) &&
        ml >= 0 && ml <= bottles.get(item) && !pack.dissolved_g &&
        !current.untreated && !current.pending_tablet,
      "Vérifie les 150 ml, le traitement de l’eau et l’absence de mélange.",
    );
    current.water_ml = ml;
  } else if (kind === "food") {
    const primary = current ? primaryQuantity(item, current) : 0;
    const carried = (current?.carried ?? 0) + direction,
      total = (current?.total ?? 0) + direction;
    requireThat(
      food.has(item) &&
        Number.isInteger(total) &&
        carried >= 0 &&
        carried <= total &&
        total <= 50000 &&
        (!receiving || !current?.carried || current.slot === "hand"),
      "Ration indisponible.",
    );
    if (!total) delete stock[item];
    else {
      let slot = !carried ? "reserve" : receiving ? "hand" : current.slot;
      let extra = current?.extra;
      if (!receiving && primary === 1 && extra?.length) {
        slot = extra[0][0];
        extra = extra.slice(1);
      }
      stock[item] = {
        carried,
        total,
        water_ml: 0,
        charge: 0,
        slot,
        ...(extra?.length ? { extra } : {}),
      };
    }
  } else if (kind === "rope") {
    requireThat(
      !pack.loan &&
        item === "corde-30" &&
        (receiving ? !current : current?.total === 1 && current.carried === 1),
      "Corde indisponible.",
    );
    pack.loan = receiving ? "borrowed" : "lent";
    stock[item] = {
      carried: +receiving,
      total: 1,
      water_ml: 0,
      charge: 0,
      slot: receiving ? "hand" : "reserve",
    };
  } else {
    requireThat(kind === "return" && item === "corde-30" && pack.loan === (receiving ? "lent" : "borrowed"));
    if (!receiving) delete stock[item];
    delete pack.loan;
  }
  const hands = Object.entries(stock).reduce(
    (n, [id, o]) =>
      n + (o.slot !== "hand" ? 0 : /^(black-diamond-distance|kiprun-trail-)/.test(id) ? 2 : primaryQuantity(id, o)),
    0,
  );
  requireThat(hands <= 2, "Libère une main avant de recevoir le don.");
  pack.transfer_seq = (pack.transfer_seq ?? 0) + 1;
}

// Both private inventories and both ordinary saves are fenced in the same
// transaction. Preserve large simulation seeds when serializing the save.
export function exchange(db, offer, container, returning = false) {
  requireThat(
    Boolean(db.get("live:" + offer.from)) === Boolean(db.get("live:" + offer.to)) || returning,
    "Activez le même mode de suivi avant le transfert.",
  );
  for (const [member, receiving] of [
    [offer.from, returning],
    [offer.to, !returning],
  ]) {
    const item = receiving && offer.kind === "water" ? container : offer.item;
    const save = db.get("save:" + member),
      live = db.get("live:" + member);
    const data = JSON.parse(save.payload, (_, value, context) =>
      Number.isInteger(value) && !Number.isSafeInteger(value) ? JSON.rawJSON(context.source) : value,
    );
    const kind = returning ? "return" : offer.kind;
    transfer(data.pack, kind, item, receiving);
    if (live && (!returning || live.inventory.loan)) {
      transfer(live.inventory, kind, item, receiving);
      live.ticket = crypto.randomUUID();
      db.put("live:" + member, live);
    }
    db.put("save:" + member, {
      ...save,
      revision: save.revision + 1,
      write: crypto.randomUUID(),
      payload: JSON.stringify(data),
      updated: new Date().toISOString(),
    });
  }
}
