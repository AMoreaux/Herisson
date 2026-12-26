import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { accountId, mountSignIns, accessMarkup, verifiedUser, linkPayload, requireAccount, takePrefill } from "./access.js";
import { backend, useClientForTests } from "./auth.js";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./project.js";

test("the login page offers both sports services and a separate camera button for bibs", () => {
  const page = accessMarkup();
  assert.doesNotMatch(page, /continuer sans|\bConnect\b/i);
  assert.match(page, /<h1>Connexion<\/h1>/);
  assert.match(page, /Explore les Pyrénées.*simule.*course en ligne\.[^]*data-email/);
  assert.doesNotMatch(page, /visiteur|sans compte|data-adventure-visitor/i);
  assert.equal(page.match(/<button/g).length, 7);
  assert.equal(page.match(/data-sport=/g).length, 2);
  assert.match(page, /data-scan-bib[\s\S]*Scanner mon dossard/);
  assert.doesNotMatch(page, /préremplir|entry-import/i);
  assert.match(page, /type="email".*required/);
  assert.match(page, /type="password".*required/);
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
    "course-ui.js",
    "course-pack.js",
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
  for (const next of ["#competition/" + "a".repeat(32), "#aventure", "#vallee/recits", "#escalade", "#alpinisme", "#parapente"]) {
    await login("custom:strava", { next });
    assert.equal(location.hash, next);
    assert.equal(takePrefill("runner"), true);
  }
  for (const options of [{ link: true }, { failed: true }, { callbackId: "another" }]) {
    await login("custom:coros", options);
    assert.equal(location.hash, "#accueil");
    assert.equal(takePrefill("runner"), false);
  }
});

test("switching service links the second identity to the verified player in either order", async t => {
  const providers = ["custom:coros", "custom:strava"];
  const next = "#competition/" + "a".repeat(32);
  const storage = () => {
    const data = new Map();
    return { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
  };
  const button = provider => ({ dataset: { sport: provider }, focus() {}, setAttribute() {} });
  const logos = providers.map(button);
  const pair = button(), back = button(), change = button(), note = {};
  const elements = {
    "[data-email]": {}, "h1": {},
    ".entry-email": { querySelector: () => ({}), elements: { password: {} } },
    ".entry-sports": { querySelectorAll: () => logos },
    ".entry-choice": { querySelector: sel => ({ "[data-pair]": pair, "[data-back]": back, "[data-switch]": change })[sel] },
    "[role=status]": {}, ".runner-account-note": note,
  };
  const root = {
    replaceChildren() {}, classList: { remove() {} },
    querySelector: sel => elements[sel], querySelectorAll: () => logos,
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ type: "opaqueredirect" });
  globalThis.document = { getElementById: () => root, body: { classList: { add() {} }, dataset: {} } };
  globalThis.window = new EventTarget();
  globalThis.sessionStorage = storage();
  const go = path => {
    globalThis.window = new EventTarget();
    globalThis.location = Object.assign(new URL(path, "https://game.example"), { assign() {}, reload() {} });
  };
  globalThis.history = { replaceState: (_, __, path) => go(path) };
  t.after(() => {
    useClientForTests(null);
    globalThis.fetch = originalFetch;
    for (const key of ["document", "window", "location", "history", "sessionStorage", "localStorage"]) delete globalThis[key];
  });
  const players = (uid, methods) => ({ id: uid, identities: methods.map(provider => ({ provider, user_id: uid, id: "42" })) });
  let user, exchanges = 0;
  const session = () => user ? { user, access_token: "game" } : null;
  const calls = [];
  useClientForTests({ auth: {
    signOut: async () => { user = null; return {}; },
    getSession: async () => ({ data: { session: session() } }),
    getUser: async () => ({ data: { user } }),
    onAuthStateChange() {},
    exchangeCodeForSession: async () => { exchanges++; return { data: { session: session() } }; },
    signInWithOAuth: async ({ provider }) => {
      calls.push(["login", provider]);
      return { data: { url: SUPABASE_URL + "/auth/v1/authorize?provider=" + provider } };
    },
    linkIdentity: async ({ provider }) => {
      calls.push(["link", provider, user.id]);
      return { data: { url: provider === "custom:coros" ? "https://mcpeu.coros.com/oauth2/authorize"
        : SUPABASE_URL + "/functions/v1/sport-login/authorize" } };
    },
  } });
  for (const first of providers) {
    const second = providers.find(p => p !== first);
    globalThis.localStorage = storage();
    user = players("original", [first]);
    // A real logout locks the old page, so load it in its own module.
    const before = await import("./access.js?before-logout=" + first);
    go("/");
    assert.equal(await before.requireAccount(), true);
    assert.equal(JSON.parse(await backend.signOut()).ok, true);
    assert.equal(before.accountId(), undefined);
    assert.equal(user, null);
    go("/" + next);
    assert.equal(await requireAccount(), false);
    const add = logos.find(b => b.dataset.sport === second);
    await add.onclick();
    assert.deepEqual(calls, []);
    assert.equal(elements[".entry-sports"].hidden, true);
    assert.ok(elements[".entry-choice"].innerHTML.includes("confirme d’abord ton compte " + (first === providers[0] ? "COROS" : "Strava")));
    back.onclick();
    assert.equal(elements[".entry-sports"].hidden, false);
    assert.deepEqual(calls, []);
    await add.onclick();
    await pair.onclick();
    assert.deepEqual(calls, [["login", first]]);
    user = players("original", [first]);
    go("/?code=first");
    assert.equal(await requireAccount(), false);
    assert.deepEqual(calls.splice(0), [["login", first], ["link", second, "original"]]);
    user = players("original", providers);
    go("/?code=second");
    assert.equal(await requireAccount(), true);
    assert.equal(accountId(), "original");
    assert.equal(location.hash, next);
    assert.equal(takePrefill("original"), true);
    assert.equal(sessionStorage.getItem("pyrenees3d.sport"), undefined);
    const hint = localStorage.getItem("pyrenees3d.signIns");
    assert.doesNotMatch(hint, /original|game|access_token/);
    assert.deepEqual(JSON.parse(hint).methods.sort(), [...providers].sort());
    user = null;
    go("/");
    await requireAccount();
    await logos.find(b => b.dataset.sport === second).onclick();
    assert.deepEqual(calls.splice(0), [["login", second]]);
  }

  // A different player at the original provider must never receive the link.
  user = players("original", [providers[1]]);
  go("/");
  await requireAccount();
  user = null;
  go("/");
  await requireAccount();
  await logos[0].onclick();
  await pair.onclick();
  user = players("someone-else", [providers[1]]);
  go("/?code=different");
  assert.equal(await requireAccount(), true);
  assert.deepEqual(calls.splice(0), [["login", providers[1]]]);
  mountSignIns(root, () => false);
  assert.match(note.textContent, /autre compte/);
  assert.equal(takePrefill("someone-else"), false);
  user = null;
  go("/");
  await requireAccount();
  await logos[0].onclick();
  await change.onclick();
  assert.deepEqual(calls.splice(0), [["login", providers[0]]]);

  // A first visit starts the chosen service immediately, without linking.
  globalThis.localStorage = storage();
  for (const logo of logos) {
    go("/");
    await requireAccount();
    await logo.onclick();
    assert.deepEqual(calls.splice(0), [["login", logo.dataset.sport]]);
    const intent = JSON.parse(sessionStorage.getItem("pyrenees3d.sport"));
    assert.equal(intent.next, "#accueil");
    assert.equal(intent.thenLink, undefined);
    assert.equal(intent.expectedTag, undefined);
    assert.equal(elements[".entry-sports"].ariaBusy, "true");
  }

  // A failed redirect leaves all login methods available for another try.
  go("/");
  await requireAccount();
  globalThis.fetch = async () => { throw Error("offline"); };
  await logos[1].onclick();
  assert.deepEqual(calls.splice(0), [["login", providers[1]]]);
  assert.equal(elements[".entry-sports"].ariaBusy, "false");
  assert.ok(logos.every(b => !b.disabled));
  assert.match(elements["[role=status]"].textContent, /Impossible d’ouvrir Strava/);
  globalThis.fetch = async () => ({ type: "opaqueredirect" });

  // A second identity may already be linked on another device.
  user = players("original", [providers[0]]);
  go("/");
  await requireAccount();
  user = null;
  go("/");
  await requireAccount();
  await logos[1].onclick();
  await pair.onclick();
  user = players("original", providers);
  go("/?code=known");
  assert.equal(await requireAccount(), true);
  assert.deepEqual(calls.splice(0), [["login", providers[0]]]);
  assert.equal(takePrefill("original"), true);

  const intent = { uid: "original", provider: providers[1], link: true, fromLogin: true, next: "#athlete" };
  const pending = () => sessionStorage.setItem("pyrenees3d.sport", JSON.stringify(intent));
  const count = exchanges;
  for (const error of ["access_denied", "identity_already_exists"]) {
    pending();
    user = players("original", [providers[0]]);
    go("/?error=denied&error_code=" + error);
    assert.equal(await requireAccount(), true);
    mountSignIns(root, () => false);
    assert.match(note.textContent, error === "access_denied" ? /non effectuée/ : /autre joueur/);
    assert.equal(accountId(), "original");
    assert.equal(takePrefill("original"), false);
  }
  pending();
  user = players("different", providers);
  go("/?code=stale");
  await requireAccount();
  assert.equal(exchanges, count);
  assert.equal(takePrefill("different"), false);
  assert.deepEqual(calls, []);
});
