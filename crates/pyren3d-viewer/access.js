import { openBibAccount } from "./bib-account.js";
import { backend, currentClient } from "./auth.js";
import { member, sportIdentity, sportProviders, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./project.js";

let userAccount, linkMessage = "", prefillAccount;

// Only a successful login can request this one-time read. This does not
// authorize storing the profile or connecting another identity.
export function takePrefill(uid) {
  if (!uid || prefillAccount !== uid) return false;
  prefillAccount = undefined;
  return true;
}
let uid,
  locked = false;
const sportKey = "pyrenees3d.sport";
export const accountId = () => uid;

export function accountReturn(search, hash) {
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.replace(/^#/, ""));
  return (
    query.has("code") ||
    query.has("token_hash") ||
    ["access_token", "refresh_token"].some((key) => fragment.has(key)) ||
    ["error", "error_code"].some((key) => query.has(key) || fragment.has(key))
  );
}

export function linkPayload(search, hash) {
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.replace(/^#/, ""));
  if (["error", "error_code"].some((key) => query.has(key) || fragment.has(key))) return null;
  const code = query.get("code");
  if (!code || query.getAll("code").length !== 1 || query.has("token_hash") ||
      fragment.has("access_token") || fragment.has("refresh_token")) return null;
  return { code };
}

export async function verifiedUser(auth) {
  const { data, error } = await auth.getSession();
  if (error || !data?.session?.access_token) return null;
  const { data: verified, error: failure } = await auth.getUser(data.session.access_token);
  const user = verified?.user;
  if (failure?.status >= 500 || failure?.name === "AuthRetryableFetchError") throw failure;
  if (failure || !member(user) || user.id !== data.session.user?.id) return null;
  return user;
}

function lock(clearAlerts = true) {
  if (locked) return;
  locked = true;
  const previous = uid;
  uid = undefined;
  if (clearAlerts && navigator.serviceWorker) {
    try {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith("aneto.alerts." + previous + ".")) localStorage.removeItem(key);
      }
    } catch {}
    navigator.serviceWorker
      .getRegistration()
      .then(async (reg) => {
        if (reg?.active?.scriptURL !== location.origin + "/race-worker.js") return;
        const sub = await reg.pushManager?.getSubscription();
        await sub?.unsubscribe();
      })
      .catch(() => {});
  }
  document.body.hidden = true;
  location.reload();
}

export async function accountToken() {
  const { data, error } = await currentClient().auth.getSession();
  if (error || !uid || data?.session?.user?.id !== uid || !data.session.access_token) {
    lock();
    throw new Error("Reconnecte-toi pour reprendre la course.");
  }
  return data.session.access_token;
}

function destination(hash) {
  // Only a game route may be restored, never a URL or an OAuth fragment.
  return /^#(competitions|competition(\/[a-f0-9]{32}|\/nouveau\/[a-z0-9-]+)?|athlete|courses?|amis|explorer|vallee|preparer\/[a-z0-9-]+|course\/[a-z0-9-]+(\/[a-z-]+)?)$/.test(hash)
    ? hash : "#accueil";
}

export async function sportRedirect(auth, provider, origin, link, request = fetch) {
  if (!Object.hasOwn(sportProviders, provider)) throw new Error("provider");
  const options = { redirectTo: origin + "/", skipBrowserRedirect: true };
  const { data, error } = link
    ? await auth.linkIdentity({ provider, options })
    : await auth.signInWithOAuth({ provider, options });
  if (error || !data?.url) throw new Error("oauth");
  const url = new URL(data.url);
  if (link) {
    // linkIdentity returns the provider URL directly.
    const endpoint = provider === "custom:strava"
      ? SUPABASE_URL + "/functions/v1/sport-login/authorize"
      : "https://mcpeu.coros.com/oauth2/authorize";
    if (url.origin + url.pathname !== endpoint) throw new Error("redirect");
  } else {
    if (url.origin !== SUPABASE_URL || url.pathname !== "/auth/v1/authorize" ||
        url.searchParams.get("provider") !== provider) throw new Error("redirect");
    // signInWithOAuth only builds a URL. An unconfigured provider would
    // otherwise navigate the player away to a raw JSON error.
    const response = await request(url, {
      redirect: "manual", credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(8000),
    });
    if (response.type !== "opaqueredirect") throw new Error("unavailable");
  }
  return url.href;
}

async function startSport(provider, link, prefill = false) {
  const url = await sportRedirect(currentClient().auth, provider, location.origin, link);
  sessionStorage.setItem(sportKey, JSON.stringify({ provider, link, uid, prefill, next: destination(location.hash) }));
  location.assign(url);
}

function sportButtons() {
  return Object.entries(sportProviders).map(([provider, name]) =>
    `<button type="button" disabled data-sport="${provider}" aria-label="${name}">
      <img src="assets/${name === "Strava" ? "strava.svg" : "coros.png"}" alt="">
    </button>`).join("");
}

export function mountSignIns(box, dirty) {
  const user = userAccount;
  if (!user || user.id !== uid) return;
  const status = box.querySelector("[role=status]");
  if (linkMessage) status.textContent = linkMessage;
  linkMessage = "";
  const buttons = box.querySelectorAll("[data-sport]");
  for (const button of buttons) {
    const provider = button.dataset.sport;
    if (sportIdentity(user, provider)) {
      button.disabled = true;
      button.textContent = "Accès au jeu actif";
      continue;
    }
    button.disabled = false;
    button.setAttribute("aria-label", "Utiliser " + sportProviders[provider] + " pour me connecter au jeu");
    button.onclick = async () => {
      if (dirty()) {
        status.textContent = "Enregistre ou annule tes modifications avant de continuer.";
        return;
      }
      for (const b of buttons) b.disabled = true;
      status.textContent = "Ouverture de " + sportProviders[provider] + "…";
      try {
        await startSport(provider, true);
      } catch {
        status.textContent = "Association indisponible. Réessaie plus tard.";
        for (const b of buttons) b.disabled = !!sportIdentity(user, b.dataset.sport);
      }
    };
  }
}

export function accessMarkup() {
  return `<main class="entry">
    <div class="hm-brand"><img src="assets/favicon.svg" alt="">Pyrénées 3D</div>
    <div class="entry-main">
      <div class="hm-kicker">Trail en temps réel</div>
      <h1>Rejoins la course</h1>
      <p>Prépare ton sac, retrouve tes amis et prends le départ dans les Pyrénées.</p>
      <div class="entry-sports" role="group" aria-label="Se connecter avec">${sportButtons()}</div>
      <label class="entry-import"><input type="checkbox" id="entry-prefill">
        <span>Préremplir ma première fiche Athlète<small>Lire mes mesures et mes sorties déjà autorisées. Je choisis ensuite ce que j’enregistre.</small></span>
      </label>
      <p role="status">Vérification de ta session…</p>
    </div>
  </main>`;
}

function showProviders(root, message) {
  const status = root.querySelector("[role=status]");
  status.textContent = message;
  const buttons = root.querySelectorAll("[data-sport]");
  for (const button of buttons) {
    button.disabled = false;
    button.onclick = async () => {
      const provider = button.dataset.sport;
      const name = sportProviders[provider];
      for (const b of buttons) b.disabled = true;
      status.textContent = "Ouverture de " + name + "…";
      try {
        await startSport(provider, false, root.querySelector("#entry-prefill").checked);
      } catch {
        for (const b of buttons) b.disabled = false;
        status.textContent = name + " est indisponible. Réessaie dans un instant.";
      }
    };
  }
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) location.reload();
  });
}

export async function requireAccount() {
  const root = document.getElementById("home");
  root.className = location.hash === "#athlete" ? "hm-access checking-athlete" : "hm-access";
  root.innerHTML = accessMarkup();
  root.hidden = false;
  document.body.classList.add("home-mode");
  document.body.hidden = false;
  if (globalThis.isSecureContext === false) {
    root.classList.remove("checking-athlete");
    root.querySelector("[role=status]").textContent =
      "Pour protéger ton compte, ouvre le jeu en HTTPS ou sur localhost.";
    return false;
  }
  const returning = accountReturn(location.search, location.hash);
  let message = "", sport;
  try {
    const init = JSON.parse(await backend.init(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY));
    if (!init.ok) throw new Error("auth");
    if (returning) {
      const payload = linkPayload(location.search, location.hash);
      try {
        sport = JSON.parse(sessionStorage.getItem(sportKey));
        sessionStorage.removeItem(sportKey);
      } catch {}
      history.replaceState(null, "", location.pathname + destination(sport?.next));
      const result = payload && JSON.parse(await backend.completeLink(JSON.stringify(payload), sport?.provider));
      if (!result?.ok) message = "Connexion annulée ou expirée. Réessaie.";
    }
    const auth = currentClient().auth;
    const user = await verifiedUser(auth);
    userAccount = user;
    uid = user?.id;
    if (uid && returning && !message && sport?.prefill === true && sport.link === false &&
        sportIdentity(user, sport.provider)) {
      prefillAccount = uid;
      if (location.hash === "#accueil") history.replaceState(null, "", location.pathname + "#athlete");
    }
    if (uid && sport?.link && sport.uid === uid && Object.hasOwn(sportProviders, sport.provider)) {
      linkMessage = sportIdentity(user, sport.provider)
        ? sportProviders[sport.provider] + " est associé à ton compte."
        : "Association non effectuée. Vérifie que le service n’est pas déjà lié à un autre compte.";
    }
    auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION") return;
      if (uid && (event === "SIGNED_OUT" || session?.user?.id !== uid || !member(session?.user))) lock();
      else if (!uid && event === "SIGNED_IN" && member(session?.user)) location.reload();
    });
    if (uid) {
      window.addEventListener("pyren3d-signout", lock, { once: true });
      await openBibAccount(auth, user);
      if (locked || uid !== user.id) return false;
      document.body.dataset.account = uid;
      window.addEventListener("pageshow", (event) => {
        if (event.persisted) lock(false);
      });
      root.replaceChildren();
      return true;
    }
    showProviders(root, message);
  } catch {
    const status = root.querySelector("[role=status]");
    status.textContent = "Connexion indisponible. Vérifie ton réseau puis réessaie.";
    const retry = document.createElement("button");
    retry.className = "hm-primary";
    retry.textContent = "Réessayer";
    retry.onclick = () => location.reload();
    root.querySelector(".entry-sports").replaceChildren(retry);
  }
  root.classList.remove("checking-athlete");
  return false;
}
