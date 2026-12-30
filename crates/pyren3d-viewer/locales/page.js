import { gestures } from "./gestures.js";
import { createTranslator } from "./translate.js";
import common from "./common.js";
import profile from "./profile.js";
import adventure from "./adventure.js";
import race from "./race.js";
import world from "./world.js";
import alpine from "./alpine.js";
import flight from "./flight.js";
import climbing from "./climbing.js";

// Use the original French labels as keys. This keeps both the JS and WASM
// renderers independent of localized text, including for old saved games.
const phrases = Object.fromEntries(Object.values(gestures).map(([fr, en, es]) => [fr, [en, es]]));
export const messages = { ...alpine, ...flight, ...climbing, ...race, ...adventure, ...profile, ...world, ...common, ...phrases };

// The same French noun can describe a camera angle or an item of gear.
export const translated = createTranslator(messages, (key, index, element) => {
  if (key === "Rejoindre" && element.closest(".hm-competitions"))
    return index === 0 ? "Join" : "Unirse";
  if (Object.hasOwn(climbing, key) && climbing[key] !== messages[key] && element.closest("#prairie-climb"))
    return climbing[key][index];
});
export { localizePage, matchesSource } from "./translate.js";
