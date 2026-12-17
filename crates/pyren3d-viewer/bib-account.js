import { athleteIdentity, avatarId } from "./race-avatar.js";
import { raceNameIssue } from "./race-catalog.js";

// Only public bib fields belong in Auth metadata. Never copy a profile object
// (appearance, health data or consent) into a session or pass it to a race.
const key = "pyrenees3d_bib";
let account;

function identity(name, badge) {
  name = typeof name === "string" ? name.trim().normalize("NFC") : "";
  return { name: name && raceNameIssue(name) ? "" : name, badge: avatarId(badge) };
}

function remote(user) {
  const value = user.user_metadata?.[key];
  return value == null ? null : identity(value.name, value.badge);
}

function same(a, b) {
  return a?.name === b?.name && a?.badge === b?.badge;
}

export function currentBib(uid) {
  return uid && account?.uid === uid ? account.bib : null;
}

// A stable public suggestion, independent of email, device storage and badge.
// Keep the list and order stable so returning athletes keep the same name.
const animals = ["Isard", "Marmotte", "Lynx", "Renard", "Aigle", "Ours", "Loup", "Gypaète"];

export function defaultBibName(uid, runners = []) {
  if (!uid) return "";
  let hash = 2166136261;
  for (const char of uid) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  const animal = animals[hash % animals.length];
  const number = Math.floor(hash / animals.length) % 9000;
  // At most ten bibs. Resolve a collision for this race only.
  for (let offset = 0; offset <= runners.length; offset++) {
    const name = animal + " " + (1000 + (number + offset) % 9000);
    if (!raceNameIssue(name, runners)) return name;
  }
  return "";
}

export function raceBib(uid, runners) {
  const bib = currentBib(uid);
  if (!bib || bib.name) return bib;
  return { ...bib, name: defaultBibName(uid, runners) };
}

export function bibWarning(uid) {
  return uid && account?.uid === uid ? account.warning : "";
}

async function read(auth, uid) {
  const { data, error } = await auth.getUser();
  if (error || data?.user?.id !== uid) throw new Error("Compte indisponible.");
  return remote(data.user);
}

async function write(auth, uid, bib) {
  const { data, error } = await auth.getSession();
  if (error || data?.session?.user?.id !== uid) throw new Error("Session expirée.");
  const result = await auth.updateUser({ data: { [key]: bib } });
  const user = result.data?.user;
  if (result.error || user?.id !== uid || !same(remote(user), bib))
    throw new Error("Enregistrement du dossard non confirmé.");
}

// Called only after getUser has verified the signed-in account. A deliberately
// cleared nickname is still an account value and must beat older device copies.
export async function openBibAccount(auth, user, storage) {
  const uid = user.id;
  const saved = remote(user);
  const local = saved ?? athleteIdentity(uid, storage);
  const bib = identity(local.name, local.badge);
  const state = { uid, bib, warning: "" };
  account = state;
  if (saved || (!bib.name && bib.badge === "sommet")) return;
  try {
    const existing = await read(auth, uid);
    if (existing) state.bib = existing;
    else await write(auth, uid, bib);
  } catch {
    state.warning = "Pseudo et avatar encore sur cet appareil. Recharge la page pour réessayer.";
  }
}

export async function refreshBib(auth, uid) {
  const state = account;
  if (!uid || state?.uid !== uid) return;
  try {
    const saved = await read(auth, uid);
    if (state !== account || !saved) return;
    account = { uid, bib: saved, warning: "" };
  } catch {
    state.warning = "Synchronisation indisponible. Dernière version connue affichée.";
  }
}

export async function saveBib(auth, uid, name, badge) {
  const state = account;
  const bib = identity(name, badge);
  if (!uid || state?.uid !== uid || bib.name !== name || bib.badge !== badge)
    throw new Error("Identité invalide.");
  const saved = await read(auth, uid);
  if (state !== account || (saved && !same(saved, state.bib) && !same(saved, bib)))
    return false;
  if (!same(saved, bib)) await write(auth, uid, bib);
  if (account !== state) return false;
  account = { uid, bib, warning: "" };
  return true;
}
