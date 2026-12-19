import { foods, portionIds, raceLimitHours } from "../crates/pyren3d-viewer/race-catalog.js";
import { diagnostics } from "./diagnostics.mjs";
import { simulationQueue } from "./simulation-queue.mjs";
import { checkpointOptions, ReplayFailure, resolveSimulation, SimulationUnavailable } from "./simulation.mjs";
import { raceProfile } from "./sectors.mjs";
import { applyPolicies } from "./race-plan.mjs";
import { RaceError, racePhase } from "./race-rules.mjs";

// Only the internal worker uses stock indices. The journal stores stable product IDs.
function workerPlan(plan, ids, eventConfig) {
  // The worker uses the presence of each policy to enable that family of
  // incidents. In manual mode it never schedules the corresponding fallback.
  if (plan.manualDecisions) {
    plan = { ...plan };
    applyPolicies(plan, {}, eventConfig);
  }
  if (!plan.kit || !plan.timeline) return plan;

  const events = plan.timeline.events.map((e) =>
    foods[e.kind]?.id ? { m: e.m, kind: "portion", index: ids.indexOf(foods[e.kind].id) } : e,
  );
  return { ...plan, timeline: { ...plan.timeline, events } };
}

function workerRequest({ id, plan, ability, commands, evolving, route = "aneto", weather, briefing, forecast, eventConfig }, elapsed, { dark, simulation }) {
  const ids = portionIds(plan.kit ?? []);
  const { course, sectors } = raceProfile(route);
  const sectorEnds = plan.timeline
    ? [...plan.timeline.efforts.slice(1).map(e => e.m), course.m]
    : sectors.map(s => s.end);
  return {
    profileKey: simulation.engine === 180 ? simulation.profile : undefined,
    entry: {
      id,
      plan: workerPlan(plan, ids, eventConfig),
      ability,
      evolving,
      eventConfig,
      dark,
      legacySlowWalk: simulation.rules === 1,
      route,
      weather,
      limit_s: raceLimitHours(course) * 3600,
      aid: course.aid,
      summit: course.summit,
      sectorEnds,
    },
    briefing,
    forecast,
    elapsed,
    commands: commands.map((d) =>
      foods[d.action]?.id ? { ...d, action: "portion", value: ids.indexOf(foods[d.action].id) } : d,
    ),
  };
}

export function raceEngine(options) {
  const simulations = simulationQueue(options);

  function simulate(room, player, elapsed, owner) {
    const request = workerRequest(player, elapsed, room);
    if (!request.forecast && !request.briefing)
      Object.assign(request, checkpointOptions(room, player, elapsed));
    return simulations.run(room.simulation.engine, request, owner);
  }

  function briefing(room) {
    // Single terrain scan per room. It contains no athlete or participant kit.
    return simulate(room, {
      id: room.id, route: room.route, weather: room.weather, evolving: room.evolving,
      eventConfig: room.eventConfig && { ...room.eventConfig, bib: 0 },
      briefing: true, commands: [],
      plan: { flasks: 1, gels: 0, jacket: false, poles: false, refill: false, climb: 50, descent: 50 },
    }, 0);
  }

  function forecast(room, strategy, ability, owner) {
    const draft = { ...strategy };
    // Keep the automatic weather and digestion policies, but never run a
    // private injury draw or use the real start time of a variable shower.
    delete draft.crampPolicy;
    delete draft.injuryPolicy;
    delete draft.blisterPolicy;
    return simulate(room, {
      id: "forecast", forecast: true, commands: [], plan: draft,
      route: room.route, evolving: room.evolving,
      weather: room.weather === "variable" ? "storm" : room.weather,
      eventConfig: room.eventConfig && {
        mode: "realiste", seed: 0, bib: 0,
        decisions: room.eventConfig.decisions,
        weatherDecisions: room.eventConfig.weatherDecisions,
        shellDecisions: room.eventConfig.shellDecisions,
      },
      ability,
    }, (room.limitHours ?? 12) * 3600, owner);
  }

  async function resolve(room) {
    try {
      room.simulation = await resolveSimulation(room, forecast);
    } catch (error) {
      diagnostics?.count("simulation.resolveFailed");
      throw error;
    }
  }

  // Save the last validated strategy with the registered ability, regardless
  // of whether a client ever opened a preview. A missing simulation version
  // blocks registration. A plan with no finish has no reference time.
  async function rememberPlan(room, player) {
    delete player.prediction;
    try {
      const result = await forecast(room, player.plan, player.ability);
      if (result.status === "finished") player.prediction = result.metrics;
    } catch (error) {
      if (error instanceof SimulationUnavailable) throw error;
      // The race can still run when the simulation worker recovers.
    }
  }

  async function advance(room, { before, elapsed, actor, claimed, retry }) {
    let resultsChanged = false;
    let phase = racePhase(before, room.players.length);
    let savedPoint = false;
    // A missed tick never loses time. Actions always use the current server second.
    if (phase === "live") {
      const alreadyFinished = room.players.every((p) => p.state);
      for (const [index, player] of room.players.entries()) {
        if (player.state) continue;
        const entry = room.eventConfig
          ? { ...player, eventConfig: { ...room.eventConfig, bib: index + 1 } }
          : player;
        // Keep private recovery data out of both the personal and public frames.
        const { metrics, checkpoint, resumedAt, ...state } = await simulate(room, entry, elapsed);
        if (state.error) {
          if (player === actor && state.errorIndex === player.commands.length - 1)
            throw new RaceError(state.error);
          // Never save or publish a partial reconstruction or leak a rival's action.
          diagnostics?.count("replay.rejected");
          console.warn("Aneto replay rejected", { engine: room.simulation.engine, errorIndex: state.errorIndex });
          throw new ReplayFailure(index + 1, state.errorIndex);
        }
        player.state = state;
        // After a lost CAS, the next tick can save the point. Do not retry
        // an optional write on every reload of the winning journal.
        if (checkpoint && !retry && state.status === "running") {
          player.checkpoint = { ...checkpoint, simulation: room.simulation };
          savedPoint = true;
        }
        if (player.state.status !== "running") {
          delete player.checkpoint;
          resultsChanged = true;
          if (state.status === "finished" && player.prediction && metrics)
            state.comparison = { planned: player.prediction, actual: metrics };
          delete player.prediction;
          delete player.ability;
          player.commands = [];
        }
      }
      if (room.players.every((p) => p.state.status !== "running")) phase = "finished";
      if (claimed && alreadyFinished) resultsChanged = true;
    }
    if (phase === "cancelled" && (claimed || room.players[0]?.ability)) {
      for (const player of room.players) {
        delete player.ability;
        delete player.prediction;
      }
      resultsChanged = true;
    }
    return { phase, resultsChanged, savedPoint };
  }

  return { briefing, forecast, resolve, rememberPlan, advance, close: simulations.close };
}
