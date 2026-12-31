// Same seconds per real second as aventure::SPEED in the shared Rust engine.
export const ADVENTURE_SPEED = 3.25;

// Keep pre-transition replays on the original timeline. Both rates meet
// at the same instant, also used by climate::game_time and the SQL gate.
const change = Date.UTC(2026, 11, 30, 21);
const sceneAtChange = Date.UTC(2026, 7, 19, 6);
export function adventureTimeMs(realMs) {
  return sceneAtChange + (realMs - change) * (realMs < change ? 6 : ADVENTURE_SPEED);
}
