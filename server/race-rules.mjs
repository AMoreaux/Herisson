export class RaceError extends Error {}
export class RaceGone extends RaceError {
  constructor() {
    super("Compétition supprimée ou expirée.");
  }
}
export class InvalidStart extends RaceError {}

export class BibDenied extends RaceError {
  constructor() {
    super("Accès au dossard expiré ou révoqué. Scanne un nouveau QR code.");
  }
}

export function check(ok, message = "Données de course invalides.") {
  if (!ok) throw new RaceError(message);
}

export function range(n, min, max) {
  check(Number.isInteger(n) && n >= min && n <= max);
  return n;
}

export function validateStart(start, now) {
  if (!Number.isSafeInteger(start) || start < now + 15000 || start > now + 30 * 86400000)
    throw new InvalidStart("Choisis un départ entre 15 secondes et 30 jours à partir de maintenant.");
}

export function racePhase(before, entrants, finished = false) {
  if (before) return "waiting";
  if (entrants < 2) return "cancelled";
  return finished ? "finished" : "live";
}
