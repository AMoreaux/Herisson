import { raceProfile } from "./sectors.mjs";
import { check, range } from "./race-rules.mjs";
import {
  validEfforts, scheduleIssue, kitFields, rainShell, product, lampIn, defaultLamp, kitIssue,
} from "../crates/pyren3d-viewer/race-catalog.js";

function flag(b) {
  check(typeof b === "boolean");
  return b;
}

export function injuryChoice(choice) {
  check(["slow", "steady", "rest"].includes(choice), "Réponse à la blessure inconnue.");
  return choice;
}

export function crampChoice(choice) {
  check(["slow", "walk", "rest", "continue"].includes(choice), "Réponse à la crampe inconnue.");
  return choice;
}

export function digestChoice(choice) {
  check(["slow", "hold", "rest", "continue"].includes(choice), "Réponse digestive inconnue.");
  return choice;
}

// Snapshot the server catalogue at registration so a later revision cannot
// change either the mass or the charge of a runner already on the course.
function lighting(p, enabled) {
  const kit = p.kit ?? [];
  const selected = lampIn(kit);
  if (!enabled) {
    check(!selected, "Cette course utilise la frontale classique.");
    return;
  }
  if (!p.lamp) return;
  const lamp = selected ?? product(defaultLamp);
  const spares = kit.find(({ id }) => id === lamp.spare)?.qty ?? 0;
  return {
    hours: lamp.hours,
    grams: lamp.masse_g + spares * product(lamp.spare).masse_g,
    spares,
    mode: range(p.lampMode ?? 1, 0, 2),
    auto: p.manualDecisions === true ? false : flag(p.autoSwap ?? false),
  };
}

function weatherPolicy(policy = {}, bag, shellDecisions) {
  check(policy && typeof policy === "object" && !Array.isArray(policy), "Consigne météo invalide.");
  const { rain = "continue", gust = "continue" } = policy;
  check(["slow", "continue", "jacket"].includes(rain), "Consigne de pluie invalide.");
  check(["slow", "continue", "rest"].includes(gust), "Consigne de rafales invalide.");
  check(rain !== "jacket" || rainShell(bag, shellDecisions), "Ajoute une veste imperméable au sac ou change la consigne de pluie.");
  if (shellDecisions) {
    const { clearing = "continue" } = policy;
    check(["continue", "remove"].includes(clearing), "Consigne d’éclaircie invalide.");
    return { rain, gust, clearing };
  }
  return { rain, gust };
}

export function applyPolicies(result, p, eventConfig) {
  if (eventConfig?.crampDecisions)
    result.crampPolicy = crampChoice(p.crampPolicy === undefined ? "slow" : p.crampPolicy);
  if (eventConfig?.decisions) result.digestPolicy = digestChoice(p.digestPolicy === undefined ? "slow" : p.digestPolicy);
  if (eventConfig?.injuryDecisions) {
    result.injuryPolicy = injuryChoice(p.injuryPolicy === undefined ? "slow" : p.injuryPolicy);
    if (eventConfig.injuryRules)
      result.blisterPolicy = injuryChoice(p.blisterPolicy === undefined ? result.injuryPolicy : p.blisterPolicy);
  }
  if (eventConfig?.weatherDecisions) result.weatherPolicy = weatherPolicy(p.weatherPolicy, result, eventConfig.shellDecisions);
}

export function plan(p, { route = "aneto", eventConfig }) {
  check(p && typeof p === "object");
  if (p.kit !== undefined) {
    const issue = kitIssue(p.kit);
    check(!issue, issue);
    p = { ...p, ...kitFields(p.kit.map(({ id, qty }) => ({ id, qty }))) };
  }
  const result = {
    ...(p.heightCm == null ? {} : { heightCm: range(p.heightCm, 100, 230) }),
    ...(p.kit ? { kit: p.kit, insulated: p.insulated } : {}),
    finish: p.finish == null || p.finish === 0 ? 0 : range(p.finish, 30, 95),
    flasks: range(p.flasks, 0, 4),
    gels: range(p.gels, 0, 14),
    poles: flag(p.poles),
    jacket: flag(p.jacket),
    refill: flag(p.refill),
    climb: 0,
    descent: 0,
  };
  for (const k of ["bars", "purees"]) if (p[k] !== undefined) result[k] = range(p[k], 0, 14);
  for (const k of ["fleece", "gloves", "lamp", "cup", "banana", "rest"])
    if (p[k] !== undefined) result[k] = flag(p[k]);
  const light = lighting(p, eventConfig?.lighting);
  if (light) result.light = light;
  if (p.manualDecisions === true && eventConfig) result.manualDecisions = true;
  else applyPolicies(result, p, eventConfig);
  if (!result.flasks) result.refill = false;
  const { course } = raceProfile(route);
  check(!result.banana || course.banana, "Pas de banane à ce ravito.");
  if (p.timeline === undefined) {
    result.climb = range(p.climb, 30, 95);
    result.descent = range(p.descent, 30, 95);
    return result;
  }
  const { efforts, events } = p.timeline ?? {};
  check(
    p.timeline?.route === undefined || p.timeline.route === route,
    "Parcours différent de la compétition.",
  );
  check(validEfforts(efforts, course), "Secteurs invalides.");
  const issue = scheduleIssue(events, result, course);
  check(!issue, issue);
  const validated = efforts.map(({ m, pace }) => ({ m, pace }));
  result.timeline = { route, efforts: validated, events: events.map(({ m, kind }) => ({ m, kind })) };
  result.climb = validated[0].pace;
  result.descent = validated.findLast((e) => e.m <= course.summit).pace;
  result.finish = 0;
  return result;
}
