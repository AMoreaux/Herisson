import { inExpedition } from "./adventure-cloud.js";
// Thin bridge between the wasm viewer and Supabase (US-13).
//

export const SUPABASE_JS_URL = "https://esm.sh/@supabase/supabase-js@2.120.0";

let client = null;
let loading = null;
let corosGrant;

// The SDK persists the whole session by default. Keep provider credentials
// out of local storage, including when a second service is linked.
export function gameStorage(storage) {
  return {
    getItem: (key) => storage.getItem(key),
    removeItem: (key) => storage.removeItem(key),
    setItem(key, value) {
      if (key.endsWith("-auth-token")) {
        const session = JSON.parse(value);
        delete session.provider_token;
        delete session.provider_refresh_token;
        value = JSON.stringify(session);
      }
      storage.setItem(key, value);
    },
  };
}

function sessionStorageAdapter() {
  try {
    const storage = globalThis.localStorage;
    if (storage) {
      const probe = "pyrenees3d.storage." + crypto.randomUUID();
      storage.setItem(probe, "1");
      storage.removeItem(probe);
      return gameStorage(storage);
    }
  } catch { /* Let the SDK use its in-memory fallback. */ }
}

export function hasCorosGrant(uid) {
  if (corosGrant && Date.now() >= corosGrant.until) corosGrant = undefined;
  return !!uid && corosGrant?.uid === uid;
}

export function takeCorosGrant(uid) {
  if (!hasCorosGrant(uid)) return null;
  const { token } = corosGrant;
  corosGrant = undefined;
  return token;
}

/** Turns whatever supabase-js or fetch threw into the shape Rust reads. */
export function normalizeError(error, status) {
  const message = String((error && error.message) || error || "");
  const httpStatus = (error && (error.status ?? error.statusCode)) ?? status ?? null;
  const retryable = error && error.name === "AuthRetryableFetchError";
  const network =
    (retryable && (!httpStatus || httpStatus === 0)) ||
    /failed to fetch|networkerror|load failed|fetch failed|network request failed/i.test(message);
  const code = (error && (error.code || error.error_code)) || null;
  return {
    ok: false,
    status: network ? null : httpStatus === 0 ? null : httpStatus,
    code: code ? String(code) : null,
    message,
    network: Boolean(network),
  };
}

const ok = (data) => JSON.stringify({ ok: true, data: data === undefined ? null : data });
const fail = (error, status) => JSON.stringify(normalizeError(error, status));

async function load(url, key) {
  if (client) return client;
  if (!loading) {
    loading = import(SUPABASE_JS_URL).then(({ createClient }) => {
      client = createClient(url, key, {
        global: {
          fetch(...args) {
            if (inExpedition()) return Promise.reject(new Error("Compte en pause pendant l’aventure."));
            return fetch(...args);
          },
        },
        auth: {
          persistSession: true,
          storage: sessionStorageAdapter(),
          autoRefreshToken: true,
          flowType: "pkce",
          detectSessionInUrl: false, // the page reads the link itself
        },
      });
      return client;
    });
    loading.catch(() => {
      loading = null;
    });
  }
  return loading;
}

/** Removes the supabase-js session from localStorage (`sb-<ref>-auth-token`). */
export function forgetStoredSession(storage = globalThis.localStorage) {
  try {
    for (const key of Object.keys(storage)) {
      if (/^sb-.+-auth-token(-code-verifier)?$/.test(key)) storage.removeItem(key);
    }
  } catch (_) {
    /* storage refused: nothing to remove */
  }
}

function sessionInfo(session) {
  if (!session || !session.user) return null;
  return {
    uid: session.user.id,
    email: session.user.email || "",
    expires_at: session.expires_at || null,
  };
}

/** The one supabase-js client once loaded, for multiplayer.js (US-24). */
export function currentClient() {
  return client;
}

/** For the unit tests: use a fake client instead of loading supabase-js. */
export function useClientForTests(fake) {
  client = fake;
}

export const backend = {
  /** Loads the client. */
  async init(url, key) {
    if (inExpedition()) return fail(new Error("Compte en pause."));
    try {
      await load(url, key);
      return ok(true);
    } catch (error) {
      return fail(error);
    }
  },

  /** The stored session, without a network call unless a refresh is due. */
  async session() {
    try {
      const { data, error } = await client.auth.getSession();
      if (error) return fail(error);
      return ok(sessionInfo(data.session));
    } catch (error) {
      return fail(error);
    }
  },

  /** `callback(json)` on SIGNED_IN, SIGNED_OUT, … (also from another tab). */
  onAuth(callback) {
    client.auth.onAuthStateChange((event, session) => {
      // Defer: supabase-js must not be re-entered from this callback.
      setTimeout(() => callback(JSON.stringify({ event, session: sessionInfo(session) })), 0);
    });
  },

  async passwordAuth(email, password, register) {
    try {
      const { data, error } = register
        ? await client.auth.signUp({
            email, password, options: { emailRedirectTo: globalThis.location.origin + "/" },
          })
        : await client.auth.signInWithPassword({ email, password });
      if (error) return fail(error);
      return ok(sessionInfo(data.session));
    } catch (error) {
      return fail(error);
    }
  },

  /** Exchange the OAuth authorization code using the locally stored PKCE verifier. */
  async completeLink(payloadJson, provider) {
    corosGrant = undefined;
    try {
      const { code } = JSON.parse(payloadJson);
      if (!code) return fail("Missing authorization code");
      const { data, error } = await client.auth.exchangeCodeForSession(code);
      const session = data?.session;
      const user = session?.user;
      if (!error && provider === "custom:coros" && user?.id &&
          user.app_metadata?.provider === provider && session.provider_token &&
          user.identities?.some(i => i.provider === provider && i.user_id === user.id)) {
        // This tab can use the grant once for prefill or a manual import.
        corosGrant = { uid: user.id, token: session.provider_token, until: Date.now() + 15 * 60_000 };
      }
      return error ? fail(error) : ok(sessionInfo(data.session));
    } catch (error) {
      return fail(error);
    }
  },

  /**
   * Closes the session of this browser (the server keeps the account). When
   * the API cannot be reached supabase-js keeps the session, so the stored
   * token is removed here: signing out never depends on the network.
   */
  async signOut() {
    corosGrant = undefined;
    try {
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) forgetStoredSession();
      return ok(true);
    } catch (error) {
      forgetStoredSession();
      return ok(true);
    } finally {
      if (typeof window !== "undefined") window.dispatchEvent(new Event("pyren3d-signout"));
    }
  },

  /** Is the project answering? Any HTTP answer counts; a failed fetch does not. */
  async ping(url, key) {
    if (inExpedition()) return ok(false);
    try {
      const response = await fetch(`${url}/auth/v1/health`, { headers: { apikey: key } });
      return response.status >= 500 ? fail(new Error(`HTTP ${response.status}`), response.status) : ok(true);
    } catch (error) {
      return fail(error);
    }
  },

  /** All rows of a table, newest first. Only tracks owned by this account are visible. */
  async select(table) {
    try {
      const { data, error, status } = await client
        .from(table)
        .select("*")
        .order("created_at", { ascending: false })
        .limit(1000);
      return error ? fail(error, status) : ok(data);
    } catch (error) {
      return fail(error);
    }
  },

  /** Insert or update by `id`; answers with the stored row. */
  async upsert(table, rowJson) {
    try {
      const { data, error, status } = await client
        .from(table)
        .upsert(JSON.parse(rowJson), { onConflict: "id" })
        .select()
        .single();
      return error ? fail(error, status) : ok(data);
    } catch (error) {
      return fail(error);
    }
  },

  async remove(table, id) {
    try {
      const { error, status } = await client.from(table).delete().eq("id", id);
      return error ? fail(error, status) : ok(true);
    } catch (error) {
      return fail(error);
    }
  },
};

if (typeof window !== "undefined") {
  window.pyren3dBackend = backend;
}
