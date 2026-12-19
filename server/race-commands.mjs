import { randomBytes } from "node:crypto";
import { avatarId } from "../crates/pyren3d-viewer/race-avatar.js";
import {
  crampRules, timeScales, darkHours, raceLimitHours, raceNameIssue, conditions, rainShell,
  packed, foods, equipment,
} from "../crates/pyren3d-viewer/race-catalog.js";
import { simulationFor } from "./simulation.mjs";
import { raceProfile } from "./sectors.mjs";
import { check, range, validateStart } from "./race-rules.mjs";
import { pairPhone } from "./race-access.mjs";
import { plan, crampChoice, digestChoice, injuryChoice } from "./race-plan.mjs";

const random = () => randomBytes(16).toString("hex");

// Snapshot at creation so later tuning cannot alter a replay or a pending choice.
const injuryRules = {
  adventure: 3,
  fall: { slow: { cap: 42, seconds: 360 }, steady: { cap: 52, seconds: 1080 }, restSeconds: 50 },
  blister: { slow: { cap: 45, seconds: 240 }, steady: { cap: 51, seconds: 720 }, restSeconds: 30 },
};

export function createRoom(body, now, nextSeed) {
  check(["strategie", "realiste"].includes(body.mode));
  validateStart(body.start, now);
  const { route = "aneto", weather = "storm", eventMode = "off", timeScale = 1 } = body;
  check(timeScales.includes(timeScale), "Vitesse de course inconnue.");
  check(["off", "realiste", "aventure"].includes(eventMode), "Mode d’imprévus inconnu.");
  const selected = typeof route === "string" && raceProfile(route);
  check(selected && !selected.course.retired, "Itinéraire inconnu.");
  check(typeof weather === "string" && Object.hasOwn(conditions, weather), "Météo inconnue.");
  check(weather !== "variable" || eventMode !== "off", "Active les imprévus pour une averse à horaire variable.");
  const limitHours = raceLimitHours(selected.course);
  const room = {
    // Keep slow-walk physiology fixed across forecasts, restarts and replays.
    // Rooms saved before this flag keep their original competition rules.
    activeWalking: true,
    limitHours,
    route: selected.course.id,
    simulation: simulationFor(selected.course.id),
    weather,
    evolving: weather === "storm" || weather === "variable",
    id: random(),
    start: body.start,
    dark: darkHours(body.start, limitHours),
    mode: body.mode,
    timeScale,
    players: [],
  };
  // Persist once in the private room. Replays never get a new seed.
  // Observation-only rooms created before decisions keep their original replay.
  if (eventMode !== "off")
    room.eventConfig = {
      mode: eventMode, seed: nextSeed(), decisions: true, lighting: true,
      weatherDecisions: room.evolving, shellDecisions: room.evolving, injuryDecisions: true, injuryRules, crampDecisions: true, crampRules,
    };
  return room;
}

function skillLevel(level) {
  // Accept only whole points on the athlete scale, including legacy levels.
  check(Number.isFinite(level) && level >= 1 && level <= 5 && Math.round(level * 25) / 25 === level);
  return level;
}

function ability(body, verified) {
  check(
    verified && body.consent === true,
    "Mode Réaliste verrouillé. Relie tes activités dans Athlète et confirme ton accord.",
  );
  // A common aerobic baseline when the provider does not measure VO₂max.
  // The three observed ratings still drive the physiology model.
  return {
    vo2: verified.vo2 == null ? 50 : range(verified.vo2, 20, 90),
    climb: skillLevel(verified.climb),
    descent: skillLevel(verified.descent),
    technique: 3,
    endurance: skillLevel(verified.endurance),
  };
}

function register(room, body, key, verified) {
  check(room.players.length < 10, "Les dix dossards sont attribués.");
  const name = typeof body.name === "string" && body.name.trim().normalize("NFC");
  const issue = raceNameIssue(name, room.players);
  check(!issue, issue);
  const player = {
    evolving: room.evolving,
    route: room.route,
    weather: room.weather,
    id: random(),
    owner: key,
    name,
    badge: avatarId(body.badge),
    plan: plan(body.plan, room),
    commands: [],
  };
  if (room.mode === "realiste") player.ability = ability(body, verified);
  room.players.push(player);
  return player;
}

function recordAction(room, body, me, elapsed, before) {
  const timeScale = room.timeScale ?? 1;
  check(!before && room.players.length >= 2, "Course inactive.");
  check(
    body.revision === me.commands.length,
    "Décision déjà traitée ou modifiée. Actualise le direct.",
  );
  // Preserve the per-player rate limit in real seconds.
  const lastCommand = me.commands.at(-1);
  check(
    me.commands.length < 1500 &&
      (!lastCommand || Math.floor(lastCommand.at / timeScale) < Math.floor(elapsed / timeScale)),
    "Attends une seconde avant de réessayer.",
  );
  const response = body.action === "digestion" && room.eventConfig?.decisions;
  const crampResponse = body.action === "cramp" && room.eventConfig?.crampDecisions;
  const injuryResponse = body.action === "injury" && room.eventConfig?.injuryDecisions;
  const weatherResponse = body.action === "weather" && room.eventConfig?.weatherDecisions;
  const lightAction = me.plan.light && ["lampMode", "swapBattery"].includes(body.action);
  const aidAction = ["refill", "cup", "banana", "rest"].includes(body.action);
  check(
    typeof body.action === "string" &&
      (response || crampResponse || weatherResponse || injuryResponse || lightAction || aidAction ||
        ["drink", "pace"].includes(body.action) ||
        Object.hasOwn(foods, body.action) ||
        Object.hasOwn(equipment, body.action)),
  );
  check(
    body.action !== "banana" || raceProfile(room.route).course.banana,
    "Pas de banane à ce ravito.",
  );
  if (body.action === "refill") check(me.plan.flasks, "Aucun contenant à remplir.");
  if (foods[body.action]) check(packed(me.plan, body.action), "Aliment absent du sac.");
  let value = 0;
  if (body.action === "lampMode") value = range(body.value, 0, 2);
  else if (body.action === "pace") value = range(body.value, 30, 95);
  else if (aidAction) value = range(body.value, 0, 1);
  check(!me.state, "Course terminée.");
  const command = { at: elapsed, action: body.action, value };
  if (response || crampResponse || weatherResponse || injuryResponse)
    command.episode = range(body.episode, 1, Number.MAX_SAFE_INTEGER);
  if (crampResponse) command.crampChoice = crampChoice(body.choice);
  if (injuryResponse) command.injuryChoice = injuryChoice(body.choice);
  if (response) command.choice = digestChoice(body.choice);
  if (weatherResponse) {
    check(["continue", "slow", "jacket", "rest"].includes(body.choice) || (room.eventConfig.shellDecisions && body.choice === "remove"), "Choix météo inconnu.");
    check(body.choice !== "jacket" || rainShell(me.plan, room.eventConfig.shellDecisions), "Aucune veste imperméable dans le sac.");
    command.weatherChoice = body.choice;
  }
  me.commands.push(command);
}

// Mutate only this attempt's journal copy. The caller computes predictions before
// saving and delivers credentials only after a successful versioned save.
export function applyCommand(room, body, { key, me, verified, now, elapsed, testAlert }) {
  const { op } = body;
  const before = now < room.start;
  if (testAlert) {
    check(me, "Dossard actif requis.");
    check(!me.nextAlertTest || now >= me.nextAlertTest, "Attends 30 s avant un autre test.");
    me.nextAlertTest = now + 30000;
  }
  // Older clients still submit a complete entry on creation.
  if (op === "create" && body.plan === undefined && body.name === undefined) {
    check(body.route && body.weather, "Choisis un itinéraire et une météo.");
  } else if (op === "create" || op === "join") {
    check(before, "Les inscriptions sont closes.");
    check(!me, "Tu as déjà un dossard.");
    return { updatedPlan: register(room, body, key, verified) };
  } else if (op === "cheer") {
    const timeScale = room.timeScale ?? 1;
    const bib = range(body.bib, 1, room.players.length);
    check(
      !before && room.players.length >= 2 && me !== room.players[bib - 1],
      "Encouragement indisponible.",
    );
    room.cheers ??= [];
    check(
      room.cheers.length < 500 && !room.cheers.some((c) => c.sender === key && elapsed - c.at < 30 * timeScale),
      "Attends 30 s avant le prochain encouragement.",
    );
    room.cheers.push({ bib, at: elapsed, sender: key, from: me?.name ?? "Un supporter" });
  } else if (op !== "read") {
    check(me, "Dossard personnel requis.");
    if (op === "pair" || op === "scan") return { credential: pairPhone(room, me, op, now) };
    if (op === "unpair") {
      delete me.phone;
    } else if (op === "prepare") {
      check(before, "Départ donné, la préparation est figée.");
      check(
        body.revision === (me.revision || 0),
        "Préparation modifiée depuis un autre appareil. Recharge la page.",
      );
      me.plan = plan(body.plan, room);
      me.revision = (me.revision || 0) + 1;
      return { updatedPlan: me };
    } else if (op === "act") {
      recordAction(room, body, me, elapsed, before);
    }
  }
  return {};
}
