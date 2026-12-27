export const defaultGear = Object.freeze({ shoes: "comfort", rack: 12, sleep: "ledge", lamp: true });

export function validGear(gear) {
  return gear !== null && typeof gear === "object" && !Array.isArray(gear)
    && ["comfort", "precision"].includes(gear.shoes)
    && [6, 12, 24].includes(gear.rack)
    && ["none", "bag", "ledge"].includes(gear.sleep)
    && typeof gear.lamp === "boolean";
}

// Tenths of a kilogram. The 4.5 kg base includes a 1 kg empty pack.
const bedding = { none: 0, bag: 12, ledge: 48 };

export function gearWeight(gear) {
  return carriedWeight(gear, null);
}

export function carriedWeight(gear, bag) {
  const shoes = gear.shoes === "comfort" ? 5 : 4;
  const kit = bag ? 35 : 45 + bedding[gear.sleep];
  return (kit + shoes + gear.rack + Number(gear.lamp)) / 10;
}
