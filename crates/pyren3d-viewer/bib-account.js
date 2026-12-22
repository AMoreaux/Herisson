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

export function defaultBibName(uid) {
  if (!uid) return "";
  let hash = 2166136261;
  for (const char of uid) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  const animal = animals[hash % animals.length];
  const number = Math.floor(hash / animals.length) % 9000;
  return animal + " " + (1000 + number);
}

// Only a confirmed account name can be used to enter a race. Automatic
// names, including collision resolution, are reserved by the database.
export function raceBib(uid) {
  const bib = currentBib(uid);
  return bib?.name && account.confirmed ? bib : null;
}

export function bibWarning(uid) {
  return uid && account?.uid === uid ? account.warning : "";
}

async function read(auth, uid) {
  const { data, error } = await auth.getUser();
  if (error || data?.user?.id !== uid) throw new Error("Compte indisponible.");
  return remote(data.user);
}

async function write(auth, uid, bib, checkName) {
  const { data, error } = await auth.getSession();
  if (error || data?.session?.user?.id !== uid) throw new Error("Session expirée.");
  const result = await auth.updateUser({ data: { [key]: bib } });
  if (result.error && bib.name && checkName) {
    const { data: taken, error } = await checkName(bib.name);
    if (!error && taken === true) return null;
  }
  const user = result.data?.user;
  if (result.error || user?.id !== uid)
    throw new Error("Enregistrement du dossard non confirmé.");
  // Auth may echo the request before the trigger has assigned a new default.
  const confirmed = bib.name ? remote(user) : await read(auth, uid);
  if (!confirmed?.name || confirmed.badge !== bib.badge || (bib.name && confirmed.name !== bib.name))
    throw new Error("Enregistrement du dossard non confirmé.");
  return confirmed;
}

// Called only after getUser has verified the signed-in account. A deliberately
// cleared nickname is still an account value and must beat older device copies.
export async function openBibAccount(auth, user, storage) {
  const uid = user.id;
  const saved = remote(user);
  const local = saved ?? athleteIdentity(uid, storage);
  const bib = identity(local.name, local.badge);
  const state = { uid, bib, confirmed: !!saved, warning: "" };
  account = state;
  if (saved || (!bib.name && bib.badge === "sommet")) return;
  try {
    const existing = await read(auth, uid);
    if (existing) state.bib = existing;
    else state.bib = await write(auth, uid, bib);
    state.confirmed = true;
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
    account = { uid, bib: saved, confirmed: true, warning: "" };
  } catch {
    state.warning = "Synchronisation indisponible. Dernière version connue affichée.";
  }
}

export async function saveBib(auth, uid, name, badge, checkName) {
  const state = account;
  const bib = identity(name, badge);
  if (!uid || state?.uid !== uid || bib.name !== name || bib.badge !== badge)
    throw new Error("Identité invalide.");
  const saved = await read(auth, uid);
  if (state !== account || (saved && !same(saved, state.bib) && !same(saved, bib)))
    return false;
  const confirmed = same(saved, bib) ? saved : await write(auth, uid, bib, checkName);
  if (account !== state) return false;
  if (!confirmed) return "taken";
  account = { uid, bib: confirmed, confirmed: true, warning: "" };
  return true;
}
