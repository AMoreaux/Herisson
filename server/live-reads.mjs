import { raceSeconds } from "../crates/pyren3d-viewer/race-catalog.js";

// Group only rooms already leased to this tick. Within four rooms, no
// unrelated race can lose more than two places to a repeated route.
export function* byProfile(batch) {
  for (let i = 0; i < batch.length; i += 4) {
    const groups = Map.groupBy(batch.slice(i, i + 4), ({ room }) =>
      room.simulation?.profile ?? room.route ?? "aneto");
    for (const group of groups.values()) yield* group;
  }
}

function expiredDecision(frame, elapsed) {
  return Object.values(frame.personal).some(({ me }) => me.state?.raceEvents?.some(event => {
    const prompt = event.digestion ?? event.weather ?? event.injury ?? event.cramp;
    return !event.end && !prompt?.decision && prompt?.deadline != null && elapsed >= prompt.deadline;
  }));
}

// A frame is not an authorization. The caller must reload the journal and
// recheck the owner, phone and simulation pin before projecting each read.
export function liveReadCache(maxRooms = 32) {
  const local = new Map();
  return {
    read(room, version, published, now) {
      const current = frame => frame?.shared.phase === "live" && frame.shared.id === room.id
        && frame.shared.version === version && frame.shared.now <= now;
      const recent = local.get(room.id);
      const useLocal = current(recent) && (!current(published) || recent.shared.now > published.shared.now);
      const frame = useLocal ? recent : published;
      if (!current(frame)) return;
      const at = raceSeconds(room, frame.shared.now);
      const elapsed = raceSeconds(room, now);
      if (frame.exactSecond && at !== elapsed) return;
      if (useLocal) {
        // At ×60 each completed 15 s trace sample starts a new 250 ms window.
        // Never fall back to an older publication across that boundary.
        if (Math.floor(at / 15) !== Math.floor(elapsed / 15)) return;
      } else {
        const ttl = Math.min(8000, Math.max(1500, 30000 / (room.timeScale ?? 1)));
        if (now - frame.shared.now >= ttl) return;
      }
      if (elapsed !== at && expiredDecision(frame, elapsed)) return;
      return frame;
    },
    remember(frame) {
      const { id, phase, timeScale } = frame.shared;
      if (phase !== "live" || timeScale !== 60) return;
      local.delete(id);
      local.set(id, frame);
      if (local.size > maxRooms) local.delete(local.keys().next().value);
    },
    forget(id) { local.delete(id); },
    clear() { local.clear(); },
  };
}
