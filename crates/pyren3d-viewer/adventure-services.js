import { esc } from "./course.js";
import { actions, button, canWake, gearTime, clock, drop, drops, main, metres, note, num, restHint, restTime } from "./adventure-ui.js";
import { art } from "./adventure-inventory.js";
import { formReading } from "./race-vitals.js";
import { localHuts } from "./adventure-maia.js";
import { nightForecast } from "./adventure-night.js";
import { impactNote, napImpact } from "./adventure-alerts.js";

export function serviceView(view) {
  return view === "kitchen" || view === "dorm" || view === "bench" || view === "wardrobe";
}

const scene = view => `<svg class="av-hut-scene" viewBox="0 0 360 150" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <use href="assets/refuge-services.svg#${view}"/></svg>`;

function blocked(s) {
  if (s.status?.incident) return note("Règle l’imprévu pour continuer.");
  if (s.status?.rest) return `<p>Repos en cours · <b class="av-remain">${clock(Math.ceil(s.status.rest.remaining))}</b></p>` +
    (canWake(s.status.rest) ? main("wake", "Se réveiller") : "");
  const busy = s.pack.busyS || s.status?.busy;
  return busy ? `<p data-gear-time>${esc(gearTime(s.pack.busyLabel, busy))}</p>` : "";
}

// The engine halves the fatigue remaining at the end of the nap. The live
// reading can still change while the player rests, so this is an estimate.
function napEffect(mental) {
  if (!Number.isFinite(mental)) return "Fatigue mentale réduite de moitié.";
  if (mental < .005) return "Fatigue mentale à 0 % · aucun gain mental attendu.";
  return "Fatigue mentale de " + num(mental * 100) + " % à environ " + num(mental * 50) + " %.";
}

// Use the HUD's readings so absorption never interrupts keyboard focus or a meal selection.
export function serviceReadings(vitals, view) {
  const c = vitals?.current;
  if (!c) return {};
  const balance = vitals.balanceMl;
  const water = balance == null ? "Indisponible" :
    (balance > 0 ? "+" : balance < 0 ? "−" : "") + num(Math.abs(balance)) + " ml";
  const values = {
    water,
    carbs: num(c.carbs / 10) + " %",
    pending: vitals.digestingG ? num(vitals.digestingG) + " g à digérer" : "",
    absorbing: vitals.absorbingMl ? num(vitals.absorbingMl) + " ml à absorber" : "",
  };
  if (view === "bench") values.condition = num((1000 - c.mental) / 10) + " %";
  if (view === "dorm") values.condition = num(formReading(vitals).value / 10) + " %";
  if (view === "bench" || view === "dorm") values.nap = napEffect((1000 - c.mental) / 1000);
  return values;
}

export function refreshReadings(root, vitals, view) {
  const values = serviceReadings(vitals, view);
  for (const field of root.querySelectorAll("[data-hut-value]")) {
    if (field.dataset.hutValue === "nap" && !values.nap) continue;
    const value = values[field.dataset.hutValue] ?? "…";
    if (field.textContent !== value) field.textContent = value;
  }
}

function readings(view) {
  const condition = view === "bench" ? "Fatigue mentale" : "Forme";
  return `<dl class="av-hut-readings">
    ${view === "kitchen" ? "" : `<div><dt>${condition}</dt><dd data-hut-value="condition"></dd></div>`}
    <div><dt>Glucides</dt><dd data-hut-value="carbs"></dd><dd data-hut-value="pending"></dd></div>
    <div><dt>Hydratation</dt><dd data-hut-value="water"></dd><dd data-hut-value="absorbing"></dd></div>
  </dl>`;
}

function fountain(pack, lock) {
  const bottles = pack.items.filter(i => i.kind === "bottle" && i.qty);
  const fill = bottles.some(i => i.waterMl < i.capacityMl);
  const stock = bottles.length ? `<small>Flasques · ${num(pack.waterMl)} ml</small>` : "";
  return `<div class="av-fountain">
    <div class="av-hut-heading"><h3>Eau gratuite</h3>${stock}</div>
    ${actions(button("cup", "Boire · " + num(pack.sipMl) + " ml", "", lock),
      bottles.length ? button("fill", fill ? "Remplir les flasques" : "Flasques pleines", "", fill ? lock : "disabled") : "")}
  </div>`;
}

export function orderButton(item) {
  return item ? main("serve", "Manger sur place · " + (item.sponsored ? "Offert" : drops(item.price)), item.id)
    : button("serve", "Choisis un plat", "", "disabled");
}

// Match the low-reserve and pending-food bands used by the HUD. A meal
// replenishes the athlete at rest, never the provisions carried on a route.
export function mealAdvice(affordable, vitals, next) {
  const carbs = vitals?.current?.carbs;
  if (!Number.isFinite(carbs)) return { item: affordable[0] };
  const pending = vitals.digestingG || 0;
  if (vitals.digestion && vitals.digestion !== "comfortable")
    return { text: "Laisse ton estomac récupérer avant de reprendre un plat." };
  if (pending >= 80 || (pending && carbs > 250))
    return { text: num(pending) + " g encore à digérer. Attends avant de te resservir." };
  if (carbs >= 900) return { text: "Réserves presque pleines. Pense à remplir tes flasques." };
  if (!affordable.length) return { text: "Aucun plat dans ton budget. L’eau reste gratuite." };
  const long = next?.supplies?.needG >= 45 || next?.seconds >= 1800;
  const target = Math.min(80 - pending, carbs <= 250 ? (long ? 70 : 45) : long ? 45 : 25);
  const options = affordable.filter(i => i.carbsG > 0 && i.carbsG + pending <= 80);
  const distance = item => Math.abs(item.carbsG - target);
  const item = options.sort((a, b) => distance(a) - distance(b) || a.price - b.price)[0];
  if (!item) return { text: "Attends que la digestion avance avant le prochain plat." };
  const reason = carbs <= 250 ? "Réserves basses" : "Pour compléter tes réserves";
  const trip = long ? " avant " + next.name : "";
  return { item, text: reason + trip + " · " + item.name + " (" + num(item.carbsG) + " g)." };
}

function kitchen(s, ui, wait) {
  const balance = s.journey?.drops ?? 0;
  const menu = s.pack.shop.filter(i => i.kind === "meal" && i.available);
  const affordable = menu.filter(i => i.price <= balance);
  const advice = mealAdvice(affordable, ui.vitals, ui.nextTrip);
  const selected = ui.meal === undefined ? advice.item : affordable.find(i => i.id === ui.meal);
  const local = localHuts[s.here.id];
  const order = affordable.length ? orderButton(selected) : button("serve", "Manger sur place", "", "disabled");
  const hours = !s.here.meal ? "Service chaud fermé" : s.here.hours?.replace(/^Gardé · /, "");
  const rows = menu.map(i => {
    const missing = i.price - balance;
    const hint = missing > 0 ? `<small class="av-short">Manque ${drops(missing)}</small>` : "";
    return `<label class="av-dish">
      ${art(i)}
      <span><b>${esc(i.name)}</b>${i.id === local?.meal ? `<small class="av-specialty">${esc(local.specialty)}</small>` : ""}<small>${i.id === "menu-montagnard" ? "Deux portions · " : ""}${num(i.carbsG)} g de glucides</small>${hint}</span>
      ${i.sponsored ? "<strong>Offert</strong>" : `<span class="av-prize" aria-label="${drops(i.price)}">${drop}${num(i.price)}</span>`}
      <input type="radio" name="meal" value="${esc(i.id)}" ${selected === i ? "checked" : ""} ${missing > 0 || wait ? "disabled" : ""}>
    </label>`;
  }).join("");
  return `<div class="av-service">
    <div class="av-hut-side">${scene("kitchen")}${readings("kitchen")}${fountain(s.pack, wait ? "disabled" : "")}</div>
    <div class="av-hut-main">
      <div class="av-hut-heading"><h3 id="av-menu-title">Au menu</h3>${hours ? `<small>${esc(hours)}</small>` : ""}</div>
      ${advice.text ? `<p class="av-meal-tip">${esc(advice.text)}</p>` : ""}
      <div role="radiogroup" aria-labelledby="av-menu-title">${rows || note("Aucun repas disponible.")}</div>
      ${!wait && s.journey?.solidarity ? button("solidarity", "Repas solidaire gratuit · 25 g de glucides · une fois par jour") : ""}
      ${wait || `<div class="av-order">${order}</div>`}
    </div>
  </div>`;
}

export function sleepLabel(hours, nights) {
  return restTime(hours * 60, nights?.find(n => n.hours === hours)?.seconds);
}

function sleepPicker(hours, locked, nights) {
  const label = sleepLabel(hours, nights);
  return `<div class="av-sleep">
    <label for="sleep-hours">Durée du sommeil</label>
    <output id="sleep-estimate" for="sleep-hours">${label}</output>
    <input id="sleep-hours" type="range" min="4" max="8" step="1" value="${hours}" aria-valuetext="${label}" ${locked ? 'disabled aria-describedby="sleep-reason"' : ""}>
    <div aria-hidden="true"><span>4 h</span><span>6 h</span><span>8 h</span></div>
  </div>`;
}

function nightButton(key, label, reason) {
  const details = key === "sleep" ? 'class="av-primary"' : "";
  const meals = key === "half-board" ? " board-meals" : "";
  const attrs = reason ? `disabled aria-describedby="${key}-reason"`
    : `${details} aria-describedby="rest-lock sleep-estimate night-effects${meals}"`;
  return button(key, label, "", attrs) +
    (reason ? `<p class="av-short" id="${key}-reason">${esc(reason)}</p>` : "");
}

function nightOptions(s, bench, hours = 8) {
  const paid = s.here.guarded && !s.journey?.guide;
  const balance = s.journey?.drops ?? 0;
  const shortage = price => paid && balance < price ? "Il te manque " + drops(price - balance) : "";
  const night = shortage(50);
  const board = s.here.meal ? shortage(100) : "Service chaud fermé";
  const recording = s.status?.recording;
  const bed = paid ? drops(50) : "Gratuit";
  const pension = paid ? drops(100) : "Offerte";
  const meals = '<small id="board-meals">Dîner inclus. Petit-déjeuner servi si tu dors jusqu’au réveil prévu.</small>';
  if (bench) return {
    buttons: `<div class="av-night-rates">
      <span>Dortoir · ${bed}</span>${night ? `<small class="av-short">${night}</small>` : ""}
      <span>Demi-pension · ${pension}</span>${board ? `<small class="av-short">${board}</small>` : ""}
      ${meals}
    </div>${button("dorm", "Voir le dortoir")}`,
  };
  const sleep = nightButton("sleep", (recording ? "Terminer la sortie et dormir" : "Dormir") + " · " + bed, night);
  const dinner = nightButton("half-board", (recording ? "Terminer la sortie en demi-pension" : "Demi-pension") + " · " + pension, board);
  return { picker: sleepPicker(hours, night, s.nights), unavailable: !!night, buttons: sleep + (s.here.guarded ? dinner + meals : "") };
}

function rest(s, view, wait, ui) {
  const bench = view === "bench";
  const night = nightOptions(s, bench, ui.sleepHours);
  const recording = s.status?.recording;
  const current = recording?.paused ? "Ta sortie reste en pause." : recording ? "Ta sortie continue." : "Même étape.";
  const nap = !s.here.guarded ? "" : `<section class="av-rest-option">
    <p id="nap-effects"><b>Sieste de ${restTime(20)}</b><br><span data-hut-value="nap">${napEffect(s.fatigue?.mental)}</span> ${current}
      ${impactNote(napImpact(s.status))}</p>
    ${bench ? button("nap", "Faire une sieste · Gratuit", "", 'class="av-primary" aria-describedby="rest-lock nap-effects"')
      : button("bench", "Voir la sieste gratuite", "", night.unavailable ? 'class="av-primary"' : "")}
  </section>`;
  const sleep = `<section class="av-rest-option">
    <p id="night-effects">${bench ? "<b>Nuit de 4 à 8 h.</b> " : ""}
      Si tu dors jusqu’au réveil prévu, ${recording ? "ta sortie se termine" : "l’étape se termine"} et les défis d’étape repartent de zéro.
      Ta tenue sèche, tu es réhydraté et tes progrès s’appliquent.
      ${s.here.guarded && !s.journey?.guide ? "En cas de réveil anticipé, la nuit reste payée." : ""}</p>
    ${night.buttons}
  </section>`;
  return `<div class="av-service">
    <div class="av-hut-side">${scene(view)}${readings(view)}
      ${wait ? "" : bench ? button("kitchen", "Aller en cuisine") : night.picker + nightForecast(s, ui)}
    </div>
    <div class="av-hut-main av-rest-options">
      <div class="av-hut-trip">Étape · ${metres(s.distance)} · D+ ${num(s.ascent)} m</div>
      <p id="rest-lock">${restHint}</p>
      ${wait || (bench || night.unavailable ? nap + sleep : sleep + nap)}
    </div>
  </div>`;
}

export function refuge(view, s, ui) {
  const h = s.here;
  if (!h?.guarded && !(h && view === "dorm")) return note("Rejoins un refuge gardé pour accéder aux services.");
  if (view === "kitchen") return kitchen(s, ui, blocked(s));
  if (view === "bench" || view === "dorm") return rest(s, view, blocked(s), ui);
  return `<h3>${esc(h.name)}</h3>${note(h.hours || "Présence non confirmée.")}
    ${actions(button("kitchen", "Cuisine"), button("dorm", "Dortoir"), button("bench", "Sieste"))}
    ${actions(button("shop", "Boutique"), button("pack", "Coffre", "", 'data-section="reserve"'))}
    ${actions(button("advice", h.meal ? "Demander conseil" : "Conseils écrits"), button("board", "Expéditions"))}
    ${actions(button("rename", "Modifier mon pseudo"))}`;
}
