import { adventureClock, massifHour } from "./adventure-hud.js";
import { dryingSummary } from "./adventure-wardrobe.js";
import { actions, button, main, num } from "./adventure-ui.js";
import { esc } from "./course.js";
import { formReading } from "./race-vitals.js";

// These are private intentions, not a GPS command, an objective or a reservation.
// Scope to this character's current stay and discard on leaving the hut.
export function stayPlan(avatar, room) {
  const key = avatar && room ? "herisson.hut.plan." + JSON.stringify([avatar, room]) : null;
  let plan = {};
  if (key) try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (saved?.room === room && saved.avatar === avatar) {
      if (typeof saved.id === "string" && saved.id.length <= 160) plan.id = saved.id;
      if (Number.isInteger(saved.hours) && saved.hours >= 4 && saved.hours <= 8) plan.hours = saved.hours;
    }
  } catch { /* The same stay can still be prepared without storage. */ }
  return {
    ...plan, avatar, room,
    save() {
      if (key) try {
        sessionStorage.setItem(key, JSON.stringify({ avatar, room, id: this.id, hours: this.hours }));
      } catch { /* Optional convenience only. */ }
    },
    clear() {
      if (key) try { sessionStorage.removeItem(key); } catch { /* Storage is disabled. */ }
    },
  };
}

export function previewNext(id, command) {
  if (!id) return null;
  try {
    const route = command("preview", { id, outing: true });
    if (route?.name && route.seconds > 0) return { ...route, id };
  } catch { /* A closed or unavailable route can be replaced at the desk. */ }
  return null;
}

function sky(weather) {
  return [weather?.label, Number.isFinite(weather?.temp) && Math.round(weather.temp) + " °C",
    Number.isFinite(weather?.wind) && "vent " + Math.round(weather.wind) + " km/h"].filter(Boolean).join(" · ");
}

export function condition(vitals) {
  const v = vitals?.current;
  if (!v || ![v.legs, v.arms, v.cardio, v.mental].every(Number.isFinite)) return null;
  return Math.round(formReading(vitals).value / 10);
}

function schedule(night, route) {
  const { hour, light } = adventureClock(night.scene, night.daylightS);
  // Route durations and daylightS are both in real seconds.
  const dark = Number.isFinite(night.daylightS) && (night.daylightS <= 0 || route?.seconds > night.daylightS);
  const arrival = route && massifHour(night.scene, route.seconds);
  return { hour, light, dark, arrival };
}

function outcome(night, next) {
  const { hour, light, dark, arrival } = schedule(night, next);
  const form = condition(night.sleep);
  const carbs = night.sleep?.current?.carbs;
  const board = night.halfBoard?.current?.carbs;
  const legs = night.sleep?.current?.legs;
  return `<strong>Réveil à ${hour}${arrival ? " · Arrivée ≈ " + arrival : ""}</strong>
    <span>${esc(sky(night.weather))}</span>
    <span class="${dark ? "av-caution" : ""}">${light}${dark && next ? " · Prévois une frontale" : ""}</span>
    ${form == null ? "" : `<span>Forme ≈ ${form} % · Jambes ${Math.round(legs / 10)} %</span>`}
    ${Number.isFinite(carbs) ? `<span>Glucides ${Math.round(carbs / 10)} %${Number.isFinite(board) ? " · " + Math.round(board / 10) + " % en demi-pension" : ""}</span>` : ""}`;
}

function comparison(rows, next, hours) {
  return rows.map(n => {
    const { hour, dark, arrival } = schedule(n, next);
    const form = condition(n.sleep);
    const daylight = Number.isFinite(n.daylightS) ? dark ? "Nuit" : "Jour" : "—";
    return `<tr${n.hours === hours ? ' aria-current="true"' : ""}><th scope="row">${n.hours} h</th><td>${hour}</td><td>${form == null ? "N/D" : form + " %"}</td><td class="${dark ? "av-caution" : ""}">${arrival || daylight}</td></tr>`;
  }).join("");
}

export function nightForecast(s, ui) {
  const rows = s.nights?.filter(n => Number.isFinite(n.scene) && n.sleep);
  if (!rows?.length) return "";
  const next = ui.nextTrip;
  const night = rows.find(n => n.hours === (ui.sleepHours ?? 8)) || rows.at(-1);
  return `<section class="av-night-forecast" aria-label="Prévisions au réveil">
    ${next ? `<b>${esc(next.name)}</b>` : ""}
    <div data-night-outcome aria-live="polite">${outcome(night, next)}</div>
    <table><caption>Comparer les réveils</caption><thead><tr><th>Repos</th><th>Réveil</th><th>Forme</th><th>${next ? "Arrivée" : "Lumière"}</th></tr></thead><tbody>
      ${comparison(rows, next, night.hours)}</tbody></table>
    ${next ? "<small>Arrivée estimée à ton allure actuelle, sans pause. Vérifie le passage au réveil.</small>" : ""}
    ${s.here?.guarded ? button("morning-trip", next ? "Changer de destination" : "Choisir une destination", next?.id) : ""}
  </section>`;
}

export function refreshForecast(root, s, ui, all = false) {
  const block = root.querySelector(".av-night-forecast");
  if (!block) return;
  const rows = s.nights?.filter(n => Number.isFinite(n.scene) && n.sleep);
  const night = rows?.find(n => n.hours === (ui.sleepHours ?? 8));
  if (!night) return;
  block.querySelector("[data-night-outcome]").innerHTML = outcome(night, ui.nextTrip);
  if (all) block.querySelector("tbody").innerHTML = comparison(rows, ui.nextTrip, night.hours);
  else block.querySelectorAll("tbody tr").forEach((row, i) => {
    if (rows[i]?.hours === night.hours) row.setAttribute("aria-current", "true");
    else row.removeAttribute("aria-current");
  });
}

export function awakening(s, ui) {
  const wake = s.journey.last?.hutWake;
  if (!s.status?.room || !wake || !ui.morning) return "";
  const { before, after, scene, weather, daylightS } = ui.morning;
  const next = ui.nextTrip;
  // The player can reopen well after the alarm. The report is timestamped
  // at the end of sleep, but the weather and daylight are current readings.
  const at = s.journey.last.at;
  const time = Number.isFinite(scene) ? adventureClock(scene, daylightS) : null;
  const alarm = Number.isFinite(at) ? massifHour(at) : time?.hour;
  const now = time && scene - at >= 60 ? "Maintenant à " + time.hour : "";
  const clothes = dryingSummary(s.pack?.items || []) || (wake.dry ? "Tenue sèche" : "Vérifie ta tenue");
  return `<section class="av-wake">
    <strong>Réveil${alarm ? " à " + alarm : ""} · ${wake.hours} h de repos</strong>
    <span>${esc([now, sky(weather), time?.light].filter(Boolean).join(" · "))}</span>
    ${after == null ? "" : `<b>Forme · ${before == null ? "" : before + " % → "}${after} %</b>`}
    <span>${esc(clothes)} · ${wake.breakfast ? "Petit-déjeuner pris" : "Sans petit-déjeuner inclus"}</span>
    ${actions(button("wardrobe", "Vestiaire"), button("kitchen", wake.breakfast ? "Eau et cuisine" : "Petit-déjeuner"))}
    ${main("morning-trip", next ? "Revoir le trajet · " + next.name : "Choisir mon étape", next?.id)}
  </section>`;
}
