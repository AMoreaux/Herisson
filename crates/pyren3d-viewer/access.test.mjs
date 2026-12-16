import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { accessMarkup, otpRequest, verifiedAccount, linkPayload } from "./access.js";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./project.js";

test("the login page offers explicit registration but no guest action", () => {
  const page = accessMarkup();
  assert.match(page, /Créer mon compte/);
  assert.match(page, /Me connecter/);
  assert.doesNotMatch(page, /visiteur|continuer sans/i);
  for (const create of [false, true])
    assert.deepEqual(otpRequest(" a@example.invalid ", create, "http://localhost:4823"), {
      email: "a@example.invalid",
      options: { shouldCreateUser: create, emailRedirectTo: "http://localhost:4823/" },
    });
  const settings = readFileSync(new URL("./src/store.rs", import.meta.url), "utf8");
  for (const value of [SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY]) assert.ok(settings.includes(value));
});

test("email links accept signup and login and reject malformed or unrelated redirects", () => {
  assert.deepEqual(linkPayload("?token_hash=x&type=signup", ""), { token_hash: "x", type: "signup" });
  assert.deepEqual(linkPayload("?token_hash=x&type=email", ""), { token_hash: "x", type: "email" });
  assert.deepEqual(linkPayload("", "#access_token=a&refresh_token=b"), {
    access_token: "a",
    refresh_token: "b",
  });
  assert.equal(linkPayload("?type=recovery&token_hash=other", ""), null);
  assert.equal(linkPayload("", "#access_token=partial"), null);
  assert.equal(linkPayload("?error_code=otp_expired", "#competition"), null);
});

test("a cached session alone cannot open the game", async () => {
  const user = { id: "account", email_confirmed_at: "2026-01-01" };
  const auth = {
    getSession: async () => ({ data: { session: { user, access_token: "opaque" } } }),
    getUser: async (token) => {
      assert.equal(token, "opaque");
      return { data: { user } };
    },
  };
  assert.equal(await verifiedAccount(auth), user.id);
  for (const candidate of [
    null,
    { ...user, id: "another" },
    { ...user, is_anonymous: true },
    { id: "account" },
  ]) {
    assert.equal(
      await verifiedAccount({ ...auth, getUser: async () => ({ data: { user: candidate } }) }),
      null,
    );
  }
  assert.equal(
    await verifiedAccount({ ...auth, getSession: async () => ({ data: { session: null } }) }),
    null,
  );
  assert.equal(await verifiedAccount({ ...auth, getUser: async () => ({ error: { status: 401 } }) }), null);
  await assert.rejects(
    verifiedAccount({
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
