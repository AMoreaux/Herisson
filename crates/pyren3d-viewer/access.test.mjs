import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { accessMarkup, verifiedUser, linkPayload, requireAccount, takePrefill } from "./access.js";
import { useClientForTests } from "./auth.js";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./project.js";

test("only sports sign-in is offered on the login page", () => {
  const page = accessMarkup();
  assert.doesNotMatch(page, /visiteur|continuer sans|<form|e-mail|Créer mon compte|\bConnect\b/i);
  assert.equal(page.match(/<button/g).length, 2);
  assert.doesNotMatch(page, /<input|préremplir|entry-import/i);
  const settings = readFileSync(new URL("./src/store.rs", import.meta.url), "utf8");
  for (const value of [SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY]) assert.ok(settings.includes(value));
});

test("email links and implicit session fragments cannot start a session", () => {
  for (const type of ["email", "signup", "magiclink"]) {
    assert.equal(linkPayload("?token_hash=x&type=" + type, ""), null);
  }
  assert.equal(linkPayload("", "#access_token=a&refresh_token=b"), null);
  assert.equal(linkPayload("?type=recovery&token_hash=other", ""), null);
  assert.equal(linkPayload("", "#access_token=partial"), null);
  assert.equal(linkPayload("?error_code=otp_expired", "#competition"), null);
});

test("a cached session alone cannot open the game", async () => {
  const user = { id: "account", identities: [{ provider: "custom:strava", user_id: "account", id: "42" }] };
  const auth = {
    getSession: async () => ({ data: { session: { user, access_token: "opaque" } } }),
    getUser: async (token) => {
      assert.equal(token, "opaque");
      return { data: { user } };
    },
  };
  assert.equal(await verifiedUser(auth), user);
  for (const candidate of [
    null,
    { ...user, id: "another" },
    { ...user, is_anonymous: true },
    { id: "account" },
    { id: "account", email_confirmed_at: "2026-01-01" },
  ]) {
    assert.equal(
      await verifiedUser({ ...auth, getUser: async () => ({ data: { user: candidate } }) }),
      null,
    );
  }
  assert.equal(
    await verifiedUser({ ...auth, getSession: async () => ({ data: { session: null } }) }),
    null,
  );
  assert.equal(await verifiedUser({ ...auth, getUser: async () => ({ error: { status: 401 } }) }), null);
  await assert.rejects(
    verifiedUser({
      ...auth,
      getUser: async () => {
        throw new Error("offline");
      },
    }),
  );
});

test("the viewer has no file import, album or watch comparison entry points", () => {
  for (const path of [
    "index.html",
    "calibration-panel.js",
    "course.js",
    "src/tracks.rs",
    "src/sortie.rs",
    "../pyren3d-terrain/src/sortie/ui.rs",
    "../pyren3d-terrain/src/track_ui.rs",
    "auth.js",
  ]) {
    const file = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.doesNotMatch(
      file,
      /type="file"|pyren3dImport|db-watch|photo-input|photo-card|photo-pins|drop-zone|from\("photos"\)|open_file_picker/,
    );
  }
});

test("every verified sports login arms prefill once for its own account without a checkbox", async t => {
  const root = { replaceChildren() {} };
  globalThis.document = {
    getElementById: () => root,
    body: { classList: { add() {} }, dataset: {} },
  };
  globalThis.window = new EventTarget();
  globalThis.history = {
    replaceState(_, __, path) { globalThis.location = new URL(path, location); },
  };
  t.after(() => {
    useClientForTests(null);
    for (const key of ["document", "window", "location", "history", "sessionStorage"]) delete globalThis[key];
  });

  async function login(provider, { next = "#accueil", link = false, callbackId = "runner", failed = false } = {}) {
    const user = { id: "runner", identities: [{ provider, user_id: "runner", id: "42" }] };
    const session = { user, access_token: "game" };
    useClientForTests({ auth: {
      exchangeCodeForSession: async () => failed ? { error: { status: 400 } } :
        { data: { session: { ...session, user: { ...user, id: callbackId } } } },
      getSession: async () => ({ data: { session } }),
      getUser: async () => ({ data: { user } }),
      onAuthStateChange() {},
    } });
    globalThis.location = new URL("https://game.example/?code=callback");
    globalThis.sessionStorage = {
      getItem: () => JSON.stringify({ provider, link, next }),
      removeItem() {},
    };
    assert.equal(await requireAccount(), true);
  }

  for (const provider of ["custom:coros", "custom:strava"]) {
    await login(provider);
    assert.equal(location.hash, "#athlete");
    assert.equal(takePrefill("another"), false);
    assert.equal(takePrefill("runner"), true);
    assert.equal(takePrefill("runner"), false);
  }
  const next = "#competition/" + "a".repeat(32);
  await login("custom:strava", { next });
  assert.equal(location.hash, next);
  assert.equal(takePrefill("runner"), true);
  for (const options of [{ link: true }, { failed: true }, { callbackId: "another" }]) {
    await login("custom:coros", options);
    assert.equal(location.hash, "#accueil");
    assert.equal(takePrefill("runner"), false);
  }
});
