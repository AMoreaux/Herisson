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
  return /^#(competitions|competition(\/[a-f0-9]{32}|\/nouveau\/[a-z0-9-]+)?|athlete|courses?|amis|explorer|vallee|aventure|preparer\/[a-z0-9-]+|course\/[a-z0-9-]+(\/[a-z-]+)?)$/.test(hash)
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
    `<button type="button" disabled data-sport="${provider}" aria-label="${name}">
      <img src="assets/${name === "Strava" ? "strava.svg" : "coros.png"}" alt="">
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
      <div class="hm-kicker">Trail en temps réel</div>
      <h1>Rejoins la course</h1>
      <p>Prépare ton sac, retrouve tes amis et prends le départ dans les Pyrénées.</p>
      <div class="entry-sports" role="group" aria-label="Accès au jeu">
        ${sportButtons()}
        <button type="button" data-scan-bib disabled aria-haspopup="dialog" aria-label="Scanner le QR code de mon dossard">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
            <path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3z"/>
            <path d="M6 6h1v1H6zM17 6h1v1h-1zM6 17h1v1H6zM13 14h4v3h4v4h-4m-3-4v5m6-8h2"/>
          </svg>QR code
        </button>
      </div>
      <div class="entry-choice" hidden></div>
      <p role="status">Vérification de ta session…</p>
      <a data-adventure-visitor href="/?visiteur=aventure#aventure">Jouer à Aventure en visiteur</a>
      <small>En solo sur cet appareil. Si tu effaces les données du navigateur, tu perdras ta partie.</small>
    </div>
  </main>`;
}

function showProviders(root, message) {
  const status = root.querySelector("[role=status]");
  status.textContent = message;
  const logos = root.querySelector(".entry-sports");
  const choice = root.querySelector(".entry-choice");
  const previous = previousPlayer();
  const known = previous.methods;
  const buttons = logos.querySelectorAll("[data-sport]");
  let original = known.length === 1 ? known[0] : null;
  if (original) {
    const other = providers.find(p => p !== original);
    const first = sportProviders[original], second = sportProviders[other];
    for (const button of buttons) {
      const primary = button.dataset.sport === original;
      button.dataset.action = primary ? "Me connecter" : "Associer";
      button.setAttribute("aria-label", primary ? "Me connecter avec " + first : "Ajouter " + second + " à ma fiche");
    }
    choice.hidden = false;
    choice.innerHTML = `<p>Pour ajouter ${second} à ta fiche, reconnecte-toi d’abord avec ${first}.</p>
      <button type="button" data-switch>Utiliser un autre compte</button>`;
    choice.querySelector("[data-switch]").onclick = () => {
      original = null;
      for (const button of buttons) {
        delete button.dataset.action;
        button.setAttribute("aria-label", sportProviders[button.dataset.sport]);
      }
      choice.innerHTML = "<p>Choisis le service de l’autre compte. S’il n’est pas encore associé, un nouveau profil sera créé.</p>";
      buttons[0].focus();
    };
  }
  async function connect(provider, thenLink) {
    const controls = root.querySelectorAll(".entry-main button");
    for (const b of controls) b.disabled = true;
    status.textContent = "Ouverture de " + sportProviders[provider] + "…";
    try {
      await startSport(provider, { thenLink, expectedTag: thenLink && original ? previous.tag : undefined });
    } catch {
      for (const b of controls) b.disabled = false;
      status.textContent = sportProviders[provider] + " est indisponible. Réessaie dans un instant.";
    }
  }
  for (const button of buttons) {
    button.disabled = false;
    button.onclick = () => {
      const provider = button.dataset.sport;
      if (original && provider !== original) return connect(original, provider);
      if (known.length) return connect(provider);
      // A regular OAuth sign-in could create a second player before we get
      // the callback. Authenticate the original account first when linking.
      const other = providers.find(p => p !== provider);
      const name = sportProviders[provider], first = sportProviders[other];
      logos.hidden = true;
      status.textContent = "";
      choice.hidden = false;
      choice.innerHTML = `<button type="button" class="hm-primary" data-single aria-describedby="entry-new">Continuer avec ${name}</button>
        <small id="entry-new">Si ${name} n’est lié à aucun compte, le jeu en créera un.</small>
        <p id="entry-question">Tu joues déjà avec ${first} ? Reconnecte-toi d’abord avec ${first} pour garder ta progression.</p>
        <button type="button" data-pair aria-describedby="entry-question">Ajouter ${name} à ma fiche</button>
        <button type="button" data-back>Retour</button>`;
      choice.querySelector("[data-pair]").onclick = () => connect(other, provider);
      const single = choice.querySelector("[data-single]");
      single.onclick = () => connect(provider);
      choice.querySelector("[data-back]").onclick = () => {
        choice.hidden = true;
        logos.hidden = false;
        status.textContent = "";
        button.focus();
      };
      single.focus();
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
      if (!result?.ok) message = "Connexion annulée ou expirée. Réessaie.";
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
