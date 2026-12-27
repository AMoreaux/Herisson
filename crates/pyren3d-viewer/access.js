import { endCloud, resumeCloud } from "./adventure-cloud.js";
import { openBibAccount } from "./bib-account.js";
import { backend, currentClient } from "./auth.js";
import { mountMassif } from "./massif.js";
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
const methodsKey = "pyrenees3d.signIns";
const providers = Object.keys(sportProviders);

// Keep a hint across sign-out, never a credential. Only the two OAuth
// authorizations and Auth's verified user can bind another identity.
async function playerTag(id) {
  const bytes = new TextEncoder().encode("pyrenees3d.signIns:" + id);
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))));
}

async function rememberMethods(user) {
  const methods = providers.filter(p => sportIdentity(user, p));
  try {
    const tag = await playerTag(user.id);
    localStorage.setItem(methodsKey, JSON.stringify({ methods, tag }));
    return tag;
  } catch {
    // No remembered account on this browser. Never continue a pending
    // automatic association if its original player cannot be checked.
    return null;
  }
}

function previousPlayer() {
  try {
    const saved = JSON.parse(localStorage.getItem(methodsKey));
    if (Array.isArray(saved?.methods) && typeof saved.tag === "string" && saved.tag)
      return { methods: providers.filter(p => saved.methods.includes(p)), tag: saved.tag };
  } catch {}
  return { methods: [] };
}

export const accountId = () => uid;

// An offline re-open can only select the local namespace last verified
// here, while that same sports session is still present. Never set uid,
// load the client, or grant access to another feature on this basis.
const lastAccount = "pyren3d.aventure.last-account";
const sessionKey = "sb-" + new URL(SUPABASE_URL).hostname.split(".")[0] + "-auth-token";
export function offlineOwner(storage = localStorage) {
  try {
    const session = JSON.parse(storage.getItem(sessionKey));
    const user = session?.user;
    if (session?.access_token && member(user) && storage.getItem(lastAccount) === user.id) return user.id;
  } catch {}
}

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
  endCloud(previous, true);
  uid = undefined;
  document.body.hidden = true;
  window.dispatchEvent(new Event("adventure-locked"));
  try {
    if (localStorage.getItem(lastAccount) === previous) localStorage.removeItem(lastAccount);
  } catch {}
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
  if (clearAlerts && previous) {
    const purge = import("./solo-recovery.js").then(({ forgetSolo }) => forgetSolo(previous));
    Promise.race([purge.catch(() => {}), new Promise(resolve => setTimeout(resolve, 1500))])
      .then(() => location.reload());
  } else location.reload();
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
  return /^#(competitions|competition(\/[a-f0-9]{32}|\/nouveau\/[a-z0-9-]+)?|athlete|courses?|amis|explorer|vallee\/recits|aventure|escalade|alpinisme|parapente|preparer\/[a-z0-9-]+|course\/[a-z0-9-]+(\/[a-z-]+)?)$/.test(hash)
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

async function startSport(provider, { link = false, thenLink, expectedTag, fromLogin = false } = {}) {
  const auth = currentClient().auth;
  if (link && (!uid || (await verifiedUser(auth))?.id !== uid)) throw new Error("account");
  const url = await sportRedirect(auth, provider, location.origin, link);
  const intent = { provider, link, uid, thenLink, expectedTag, fromLogin, next: destination(location.hash) };
  sessionStorage.setItem(sportKey, JSON.stringify(intent));
  location.assign(url);
}

function associationResult(provider, linked, code) {
  const name = sportProviders[provider];
  if (linked) return name + " est associé. Tu peux te connecter avec Strava ou COROS.";
  if (code === "identity_already_exists" || code === "identity_already_linked")
    return "Ce compte " + name + " est déjà lié à un autre joueur. Les deux profils restent séparés.";
  return "Association avec " + name + " non effectuée. Réessaie depuis Mes services.";
}

function sportButtons() {
  return Object.entries(sportProviders).map(([provider, name]) =>
    `<button type="button" disabled data-sport="${provider}">
      Continuer avec <img src="assets/${name === "Strava" ? "strava.svg" : "coros.png"}" alt="${name}">
    </button>`).join("");
}

export function mountSignIns(box, dirty) {
  const user = userAccount;
  if (!user || user.id !== uid) return;
  const status = box.querySelector("[role=status]");
  const linked = providers.every(p => sportIdentity(user, p));
  box.querySelector(".runner-account-note").textContent = linkMessage || (linked
    ? "Strava et COROS ouvrent la même fiche et les mêmes courses."
    : "Associe les deux services pour retrouver ta fiche et tes courses avec l’un ou l’autre.");
  const buttons = box.querySelectorAll("[data-sport]");
  for (const button of buttons) {
    const provider = button.dataset.sport;
    if (sportIdentity(user, provider)) {
      button.disabled = true;
      button.textContent = "Associé à mon compte";
      button.setAttribute("aria-label", sportProviders[provider] + " associé à ton compte");
      continue;
    }
    button.disabled = false;
    button.setAttribute("aria-label", "Associer " + sportProviders[provider] + " à mon compte");
    button.onclick = async () => {
      if (dirty()) {
        status.textContent = "Enregistre ou annule tes modifications avant de continuer.";
        return;
      }
      for (const b of buttons) b.disabled = true;
      status.textContent = "Ouverture de " + sportProviders[provider] + "…";
      try {
        await startSport(provider, { link: true });
      } catch {
        status.textContent = "Association indisponible. Réessaie plus tard.";
        for (const b of buttons) b.disabled = !!sportIdentity(user, b.dataset.sport);
      }
    };
  }
}

export function accessMarkup() {
  return `<main class="entry">
    <div class="hm-brand"><img src="/assets/app/mark.png" alt="">Hérisson</div>
    <div class="entry-main">
      <h1>Connexion</h1>
      <p role="status">Vérification en cours…</p>
      <div class="entry-sports">
        <p>Explore les Pyrénées en 3D, simule une sortie de trail ou participe à une course en ligne.</p>
        <div class="entry-providers">
          <button type="button" class="hm-primary" data-email disabled>Continuer avec un e-mail</button>
          ${sportButtons()}
        </div>
        <span class="entry-or">ou</span>
        <button type="button" data-scan-bib disabled aria-haspopup="dialog">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
            <path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3z"/>
            <path d="M6 6h1v1H6zM17 6h1v1h-1zM6 17h1v1H6zM13 14h4v3h4v4h-4m-3-4v5m6-8h2"/>
          </svg>Scanner mon dossard
        </button>
      </div>
      <form class="entry-email" hidden>
        <label>Adresse e-mail<input name="email" type="email" autocomplete="email" required></label>
        <label>Mot de passe<input name="password" type="password" autocomplete="current-password" required></label>
        <button class="hm-primary" type="submit">Se connecter</button>
        <button type="button" data-mode>Créer un compte</button>
        <button type="button" data-back>Retour</button>
      </form>
      <div class="entry-choice" hidden></div>
    </div>
  </main>`;
}

function showProviders(root, message) {
  const status = root.querySelector("[role=status]");
  status.textContent = message;
  const options = root.querySelector(".entry-sports");
  const choice = root.querySelector(".entry-choice");
  const { methods, tag } = previousPlayer();
  const original = methods.length === 1 ? methods[0] : null;

  const emailButton = root.querySelector("[data-email]");
  const form = root.querySelector(".entry-email");
  const submit = form.querySelector("[type=submit]");
  const mode = form.querySelector("[data-mode]");
  const title = root.querySelector("h1");
  const password = form.elements.password;
  let register = false;
  function setMode(signup) {
    register = signup;
    title.textContent = signup ? "Créer un compte" : "Connexion";
    submit.textContent = signup ? "Créer mon compte" : "Se connecter";
    mode.textContent = signup ? "Déjà un compte ? Se connecter" : "Créer un compte";
    password.autocomplete = signup ? "new-password" : "current-password";
    status.textContent = "";
  }
  emailButton.disabled = false;
  emailButton.onclick = () => {
    options.hidden = true;
    form.hidden = false;
    setMode(false);
    form.elements.email.focus();
  };
  mode.onclick = () => setMode(!register);
  form.querySelector("[data-back]").onclick = () => {
    form.reset();
    setMode(false);
    form.hidden = true;
    options.hidden = false;
    emailButton.focus();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    for (const control of form.elements) control.disabled = true;
    status.textContent = "Vérification en cours…";
    try {
      const result = JSON.parse(await backend.passwordAuth(form.elements.email.value.trim(), password.value, register));
      password.value = "";
      if (result.ok && result.data?.uid) {
        location.reload();
        return;
      }
      if (result.ok && register) {
        setMode(false);
        status.textContent = "Consulte tes e-mails pour confirmer ton adresse, puis connecte-toi.";
      } else if (result.status === 429) {
        status.textContent = "Trop de tentatives. Réessaie plus tard.";
      } else if (result.code === "weak_password") {
        status.textContent = "Choisis un mot de passe plus long et plus complexe.";
      } else if (result.code === "email_not_confirmed") {
        status.textContent = "Confirme ton adresse avec le lien reçu par e-mail.";
      } else if (result.network) {
        status.textContent = "Connexion indisponible. Réessaie dans un instant.";
      } else {
        status.textContent = register ? "Inscription impossible. Vérifie tes informations." : "Adresse ou mot de passe incorrect.";
      }
    } finally {
      for (const control of form.elements) control.disabled = false;
    }
  };

  async function connect(provider, thenLink) {
    const controls = root.querySelectorAll(".entry-main button");
    options.ariaBusy = "true";
    for (const b of controls) b.disabled = true;
    status.textContent = "Ouverture de " + sportProviders[provider] + "…";
    try {
      await startSport(provider, { thenLink, expectedTag: thenLink ? tag : undefined });
    } catch {
      options.ariaBusy = "false";
      for (const b of controls) b.disabled = false;
      status.textContent = "Impossible d’ouvrir " + sportProviders[provider] + ". Réessaie.";
    }
  }

  for (const button of options.querySelectorAll("[data-sport]")) {
    const provider = button.dataset.sport;
    button.disabled = false;
    button.onclick = () => {
      if (!original || original === provider) return connect(provider);

      // Only offer linking when switching away from a known, single login.
      // Verify that player before authorizing the other service.
      const first = sportProviders[original], second = sportProviders[provider];
      options.hidden = true;
      status.textContent = "";
      choice.hidden = false;
      choice.innerHTML = `<p id="entry-question">Pour garder ta progression, confirme d’abord ton compte ${first}.</p>
        <button type="button" class="hm-primary" data-pair aria-describedby="entry-question">Associer ${second} à mon compte</button>
        <button type="button" data-switch>Utiliser un autre compte</button>
        <button type="button" data-back>Retour</button>`;
      const pair = choice.querySelector("[data-pair]");
      pair.onclick = () => connect(original, provider);
      choice.querySelector("[data-switch]").onclick = () => connect(provider);
      choice.querySelector("[data-back]").onclick = () => {
        choice.hidden = true;
        options.hidden = false;
        status.textContent = "";
        button.focus();
      };
      pair.focus();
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
      "Ouvre le jeu en HTTPS pour te connecter.";
    return false;
  }
  // A reload inside Aventure may resume only a server-confirmed expedition
  // for the last local account. Other routes still require normal login.
  if (location.hash === "#aventure" && !location.search) {
    try {
      const session = await resumeCloud(offlineOwner());
      if (session) {
        uid = session.owner;
        document.body.dataset.account = uid;
        root.replaceChildren();
        window.addEventListener("hashchange", () => {
          if (location.hash !== "#aventure") location.reload();
        });
        window.addEventListener("storage", () => { if (offlineOwner() !== uid) lock(false); });
        window.addEventListener("pyren3d-signout", lock, { once: true });
        return true;
      }
    } catch {
      root.querySelector("[role=status]").textContent = "Reprise indisponible.";
      const retry = document.createElement("button");
      retry.textContent = "Réessayer";
      retry.onclick = () => location.reload();
      const login = document.createElement("button");
      login.textContent = "Retour à l’accueil";
      login.onclick = () => { endCloud(offlineOwner(), true); location.replace("/#accueil"); location.reload(); };
      root.querySelector(".entry-providers").replaceChildren(retry, login);
      root.classList.remove("checking-athlete");
      return false;
    }
  }
  const returning = accountReturn(location.search, location.hash);
  let message = "", sport, signedInUid, linkError;
  linkMessage = "";
  prefillAccount = undefined;
  try {
    const init = JSON.parse(await backend.init(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY));
    if (!init.ok) throw new Error("auth");
    if (returning) {
      const payload = linkPayload(location.search, location.hash);
      linkError = new URLSearchParams(location.search).get("error_code") ||
        new URLSearchParams(location.hash.slice(1)).get("error_code");
      try {
        sport = JSON.parse(sessionStorage.getItem(sportKey));
        sessionStorage.removeItem(sportKey);
      } catch {}
      history.replaceState(null, "", location.pathname + destination(sport?.next));
      // Do not exchange an association code after a logout or account switch.
      const sameAccount = !sport?.link || (sport.uid && (await verifiedUser(currentClient().auth))?.id === sport.uid);
      const result = payload && sameAccount && JSON.parse(await backend.completeLink(JSON.stringify(payload), sport?.provider));
      if (!result?.ok) message = "Connexion interrompue. Réessaie.";
      else if (sport?.link === false || (sport?.fromLogin && result.data?.uid === sport.uid)) {
        signedInUid = result.data?.uid;
      }
    }
    const auth = currentClient().auth;
    const user = await verifiedUser(auth);
    userAccount = user;
    uid = user?.id;
    const tag = uid && await rememberMethods(user);
    if (uid && uid === signedInUid && sportIdentity(user, sport.provider)) {
      if (location.hash === "#accueil") history.replaceState(null, "", location.pathname + "#athlete");
      const target = sport.thenLink;
      const changedPlayer = sport.expectedTag && sport.expectedTag !== tag;
      if (changedPlayer) {
        linkMessage = "Tu as confirmé un autre compte. Aucun service n’a été associé.";
      } else if (!sport.link && providers.includes(target) && !sportIdentity(user, target)) {
        try {
          await startSport(target, { link: true, fromLogin: true });
          return false;
        } catch {
          linkMessage = associationResult(target, false);
        }
      }
      if (!changedPlayer) prefillAccount = uid;
    }
    if (uid && sport?.link && sport.uid === uid && providers.includes(sport.provider)) {
      linkMessage = associationResult(sport.provider, sportIdentity(user, sport.provider), linkError);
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
      try { localStorage.setItem(lastAccount, uid); } catch {}
      window.addEventListener("pageshow", (event) => {
        if (event.persisted) lock(false);
      });
      root.replaceChildren();
      return true;
    }
    showProviders(root, message);
    mountMassif(root.querySelector(".entry"));
  } catch {
    const status = root.querySelector("[role=status]");
    status.textContent = "Connexion indisponible. Réessaie dans un instant.";
    const retry = document.createElement("button");
    retry.className = "hm-primary";
    retry.textContent = "Réessayer";
    retry.onclick = () => location.reload();
    root.querySelector(".entry-providers").replaceChildren(retry);
  }
  root.classList.remove("checking-athlete");
  return false;
}
