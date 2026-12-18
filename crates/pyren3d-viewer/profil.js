// Transport of the runner profile (US-25), `public.profil_physio`.
//
// Thin on purpose: the wasm decides everything (pyren3d-terrain
// `physio/storage.rs`): who may send, when, and what. This file only moves
// one row between the wasm and Supabase, on the supabase-js client of
// auth.js (no second auth client, publishable key only). Two locks of its
// own, under the wasm's decision:
//   * no account (`user_id` empty): no network call at all (visitors);
//   * no `consent_at` in a row: it is never sent (health data, GDPR art. 9).
// Revoking the consent is `remove(uid)`: the row is deleted.
//
// Every function returns JSON text, `{"ok":true,"data":…}` or the failure
// shape of auth.js (`normalizeError`), and never throws.
//
// DEV ONLY: with `?profil=dev-compte` in the address the wasm calls
// `configure("dev")`: the rows then live in memory in this tab (an emulated
// account, for headless screenshots of the consent flow), and Supabase is
// never contacted. Off by default.

import { currentBib, saveBib } from "./bib-account.js";
import { accountId } from "./access.js";
import { calibrationPanel, clearCalibration } from "./calibration-panel.js";
import { ratingModel } from "../../supabase/functions/_shared/coros/ratings.js";
import { accountCall, activityPanel, courseSamples } from "./coros.js";
import { currentClient, normalizeError } from "./auth.js";

export const TABLE = "profil_physio";

let mode = "supabase";
const devRows = new Map();
let clientSource = () => currentClient();

const ok = (data) => JSON.stringify({ ok: true, data: data === undefined ? null : data });
const fail = (error, status) => JSON.stringify(normalizeError(error, status));
const refuse = (code, message) =>
  JSON.stringify({ ok: false, status: null, code, message, network: false });

// A successful HTTP response alone does not confirm a private profile.
function confirmed(row, uid) {
  return row?.user_id === uid &&
    ["mass_kg", "vo2max", "hr_max", "hr_rest"].every(key => Number.isFinite(row[key])) &&
    Number.isFinite(Date.parse(row.consent_at)) && Number.isFinite(Date.parse(row.updated_at));
}

// A null column predates sync. A saved "reserve" or { sex: null } is an
// explicit reset and must win over another device's previous settings.
export function legacySettings(row, storage) {
  const patch = {};
  if (!row?.user_id || !confirmed(row, row.user_id)) return patch;
  function local(key) {
    try {
      return JSON.parse((storage ?? localStorage).getItem(key + row.user_id));
    } catch {
      return null;
    }
  }
  if (row.appearance === null) {
    const sex = local("pyrenees3d.avatar.v1.")?.appearance?.sex;
    if (sex === "female" || sex === "male") patch.appearance = { sex };
  }
  if (row.hr_zones === null) {
    const zones = local("pyren3d.hr_zones.v1.");
    const starts = zones?.custom;
    if (zones === "max") patch.hr_zones = zones;
    else if (Array.isArray(starts) && starts.length === 5 &&
      starts.every((n, i) => Number.isInteger(n) && n >= 30 && n <= Math.round(row.hr_max) &&
        (i === 0 || n > starts[i - 1]))) patch.hr_zones = { custom: starts };
  }
  return patch;
}

function settingsMatch(row, saved) {
  return (row.appearance === undefined || (saved.appearance && saved.appearance.sex === row.appearance.sex))
    && (row.hr_zones === undefined || JSON.stringify(row.hr_zones) === JSON.stringify(saved.hr_zones));
}

// One-time upgrade for explicitly linked, still synchronized fields only.
// Do not use the extended GPS/health consent or persist provider observations.
export async function populationPatch(row, call = accountCall, current = accountId) {
  const { user_id: uid, aptitudes } = row;
  if (!uid || !confirmed(row, uid) || !aptitudes || current() !== uid) return {};
  const providers = ["coros_sync", "strava_sync"];
  const owned = (key) =>
    providers.filter((name) => Array.isArray(row[name]?.fields) && row[name].fields.includes(key));
  const patch = {};
  await Promise.all(
    providers.map(async (name) => {
      const sync = row[name];
      if (!sync?.link || !Array.isArray(sync.fields)) return;
      const rated = Array.isArray(sync.population_v2) ? sync.population_v2 : [];
      const fields = ["climb", "descent", "endurance"].filter(
        (key) =>
          sync.fields.includes(key) &&
          !rated.includes(key) &&
          owned(key).length === 1 &&
          aptitudes[key] >= 1 &&
          aptitudes[key] <= 5 &&
          Number.isFinite(aptitudes[key]),
      );
      if (!fields.length) return;
      try {
        const provider = name.split("_")[0];
        const signal = AbortSignal.timeout(20000);
        const data = await call(uid, { action: "read", link: sync.link }, signal, provider);
        if (
          signal.aborted ||
          current() !== uid ||
          data.link !== sync.link ||
          data.failed ||
          !Array.isArray(data.rows)
        )
          return;
        const done = [];
        for (const key of fields) {
          const result = data.rows.find((r) => r.key === key);
          if (
            result?.ratingModel !== ratingModel ||
            !Number.isInteger(result.score) ||
            result.score < 0 ||
            result.score > 100
          )
            continue;
          patch.aptitudes ??= { ...aptitudes };
          patch.aptitudes[key] = (25 + result.score) / 25;
          done.push(key);
        }
        if (done.length) patch[name] = { ...sync, population_v2: [...rated, ...done] };
      } catch {
        /* Offline, expired or unlinked. Leave this provider untouched. */
      }
    }),
  );
  return current() === uid ? patch : {};
}

/** For the unit tests: a fake supabase-js client. */
export function useClientForTests(fake) {
  clientSource = () => fake;
}

/** For the unit tests: back to the supabase backend, empty dev store. */
export function resetForTests() {
  mode = "supabase";
  devRows.clear();
}

function client() {
  const c = clientSource();
  if (!c) throw new Error("supabase-js indisponible");
  return c;
}

export const profil = {
  /** `"dev"` (in-memory account, `?profil=dev-compte`) or `"supabase"`. */
  configure(which) {
    mode = which === "dev" ? "dev" : "supabase";
    return ok(mode);
  },

  // Independent of the optional health profile and its consent.
  bib() {
    const bib = mode === "supabase" && currentBib(accountId());
    return bib ? JSON.stringify({ alias: bib.name, badge: bib.badge }) : "";
  },

  async saveBib(uid, alias, badge) {
    if (mode !== "supabase" || !uid || uid !== accountId()) return refuse("no_account", "Compte indisponible.");
    try {
      const db = client();
      const saved = await saveBib(db.auth, uid, alias, badge,
        candidate => db.rpc("bib_name_taken", { candidate }));
      if (saved === "taken") return refuse("bib_taken", "Ce pseudo est déjà pris. Choisis-en un autre.");
      return ok(saved);
    } catch (error) {
      return fail(error);
    }
  },

  /** The account's row, or null. */
  async load(uid) {
    if (!uid) return refuse("no_account", "pas de compte : profil local seulement");
    if (mode === "dev") return ok(devRows.get(uid) ?? null);
    try {
      const read = () => client().from(TABLE).select("*").eq("user_id", uid).maybeSingle();
      let { data, error, status } = await read();
      if (error) return fail(error, status);
      if (data === null) return ok(null);
      if (!confirmed(data, uid))
        return refuse("invalid_profile", "Impossible de vérifier la fiche du compte.");
      const patch = { ...legacySettings(data), ...(await populationPatch(data)) };
      if (patch.aptitudes && accountId() !== uid) return refuse("no_account", "Compte modifié.");
      if (Object.keys(patch).length) {
        // Never insert on login. A concurrent change or revoked consent wins.
        const result = await client().from(TABLE).update(patch).eq("user_id", uid)
          .eq("updated_at", data.updated_at).select().maybeSingle();
        if (result.error) return ok(data);
        if (!result.data) {
          ({ data, error, status } = await read());
          if (error) return fail(error, status);
          if (data === null) return ok(null);
        } else {
          data = result.data;
        }
        if (!confirmed(data, uid))
          return refuse("invalid_profile", "Impossible de vérifier la fiche du compte.");
      }
      return ok(data);
    } catch (error) {
      return fail(error);
    }
  },

  /** Insert or update the account's row; only with `consent_at`. */
  async save(rowJson, expected = "") {
    let row;
    try {
      row = JSON.parse(rowJson);
    } catch (error) {
      return refuse("bad_row", String(error));
    }
    if (!row || !row.user_id) return refuse("no_account", "pas de compte : profil local seulement");
    if (!row.consent_at) return refuse("consent_required", "consentement requis");
    if (mode === "dev") {
      const previous = devRows.get(row.user_id);
      if (expected && previous?.updated_at !== expected)
        return refuse("stale_profile", "Fiche modifiée ailleurs. Rechargez la page avant de réessayer.");
      const stored = { ...previous, ...row, updated_at: new Date().toISOString() };
      devRows.set(row.user_id, stored);
      return ok(stored);
    }
    try {
      const table = client().from(TABLE);
      // A one-click update must never recreate a revoked profile or overwrite
      // changes made on another device since the athlete sheet was opened.
      const { data, error, status } = expected
        ? await table.update(row).eq("user_id", row.user_id).eq("updated_at", expected).select().maybeSingle()
        : await table.upsert(row, { onConflict: "user_id" }).select().single();
      if (expected && !error && !data)
        return refuse("stale_profile", "Fiche modifiée ailleurs. Rechargez la page avant de réessayer.");
      if (error) return fail(error, status);
      if (!confirmed(data, row.user_id) || !settingsMatch(row, data) || Date.parse(data.consent_at) !== Date.parse(row.consent_at))
        return refuse("unconfirmed_save", "La base n’a pas confirmé la sauvegarde.");
      return ok(data);
    } catch (error) {
      return fail(error);
    }
  },

  /** Revoked consent: the row is deleted. */
  async remove(uid) {
    if (!uid) return refuse("no_account", "pas de compte : profil local seulement");
    if (mode === "dev") {
      devRows.delete(uid);
      return ok(true);
    }
    try {
      const { error, status } = await client().from(TABLE).delete().eq("user_id", uid);
      return error ? fail(error, status) : ok(true);
    } catch (error) {
      return fail(error);
    }
  },
};

if (typeof window !== "undefined") {
  window.pyren3dProfil = profil;
  window.pyren3dCalibrationPanel = calibrationPanel;
  window.pyren3dActivityPanel = (reset, ...args) => {
    if (reset) clearCalibration();
    activityPanel(reset, ...args);
  };
  window.pyren3dCourseSamples = courseSamples;
}
