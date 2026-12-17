import { openBibAccount } from "./bib-account.js";
import { backend, currentClient } from "./auth.js";
import { member, sportIdentity, sportProviders, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./project.js";

let userAccount, linkMessage = "";
let uid,
  locked = false;
const sportKey = "pyrenees3d.sport";
const destinationKey = "pyrenees3d.login.return";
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
  if (query.has("code")) {
    const code = query.get("code");
    if (!code || query.getAll("code").length !== 1 || query.has("token_hash") ||
        fragment.has("access_token") || fragment.has("refresh_token")) return null;
    return { code };
  }
  const type = query.get("type");
  const token_hash = query.get("token_hash");
  if (token_hash && ["email", "magiclink", "signup"].includes(type)) return { token_hash, type };
  const access_token = fragment.get("access_token"),
    refresh_token = fragment.get("refresh_token");
  return access_token && refresh_token ? { access_token, refresh_token } : null;
}

export function otpRequest(email, signup, origin) {
  return { email: email.trim(), options: { shouldCreateUser: signup, emailRedirectTo: origin + "/" } };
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
    const allowed = provider === "custom:strava"
      ? ["https://www.strava.com"]
      : ["https://mcpeu.coros.com", "https://mcp.coros.com", "https://mcpus.coros.com", "https://mcpcn.coros.com"];
    if (!allowed.includes(url.origin)) throw new Error("redirect");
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

async function startSport(provider, link) {
  const url = await sportRedirect(currentClient().auth, provider, location.origin, link);
  // A sport login returns to this tab. Email links can open a different one.
  sessionStorage.setItem(sportKey, JSON.stringify({ provider, link, uid, next: destination(location.hash) }));
  location.assign(url);
}

function sportButtons() {
  return Object.entries(sportProviders).map(([provider, name]) =>
    `<button type="button" disabled data-sport="${provider}" aria-label="${name} Connect">
      <img src="assets/${name === "Strava" ? "strava.svg" : "coros.png"}" alt="${name}">Connect
    </button>`).join("");
}

export function mountSignIns(box, dirty) {
  const user = userAccount;
  if (!user || user.id !== uid) return;
  box.innerHTML = `<h2>Connexion au jeu</h2>
    <p>Associe un service pour te connecter sans e-mail. Tes activités restent séparées.</p>
    <div class="entry-sports">${sportButtons()}</div><p role="status"></p>`;
  const status = box.querySelector("[role=status]");
  status.textContent = linkMessage;
  linkMessage = "";
  const buttons = box.querySelectorAll("[data-sport]");
  for (const button of buttons) {
    const provider = button.dataset.sport;
    if (sportIdentity(user, provider)) {
      button.textContent = sportProviders[provider] + " associé";
      button.removeAttribute("aria-label");
      continue;
    }
    button.disabled = false;
    button.setAttribute("aria-label", "Associer " + sportProviders[provider]);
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
      <form>
        <div class="entry-sports">${sportButtons()}</div>
        <p class="entry-hint">Déjà inscrit par e-mail ? Associe d’abord Strava ou COROS depuis ta fiche Athlète.</p>
        <div class="entry-divider">ou par e-mail</div>
        <div class="entry-choice" role="group" aria-label="Accès au compte">
          <button type="button" aria-pressed="true" data-login>Me connecter</button>
          <button type="button" aria-pressed="false" data-create>Créer mon compte</button>
        </div>
        <label for="entry-email">Adresse e-mail</label>
        <input type="email" required autocomplete="email" placeholder="toi@exemple.fr" id="entry-email" maxlength="254">
        <button class="hm-primary" type="submit" disabled>Recevoir mon lien de connexion</button>
        <p role="status">Vérification de ta session…</p>
      </form>
    </div>
  </main>`;
}

function showForm(root, message) {
  const form = root.querySelector("form");
  const email = form.querySelector("input");
  const send = form.querySelector('[type="submit"]');
  const login = form.querySelector("[data-login]");
  const create = form.querySelector("[data-create]");
  const status = form.querySelector("[role=status]");
  const sports = form.querySelectorAll("[data-sport]");
  let opening = false,
    signup = false,
    waiting = false,
    retryAt = 0;
  function paint() {
    const seconds = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
    send.disabled = waiting || opening || seconds > 0;
    for (const button of sports) button.disabled = waiting || opening;
    login.disabled = create.disabled = email.disabled = waiting || opening;
    send.textContent = waiting
      ? "Envoi…"
      : seconds
        ? "Renvoyer dans " + seconds + " s"
        : signup
          ? "Recevoir mon lien d’inscription"
          : "Recevoir mon lien de connexion";
    login.setAttribute("aria-pressed", String(!signup));
    create.setAttribute("aria-pressed", String(signup));
  }
  function select(createAccount) {
    signup = createAccount;
    status.textContent = signup
      ? "Confirme ton adresse par e-mail pour créer ton compte Pyrénées 3D."
      : "Un lien à usage unique, sans mot de passe.";
    paint();
  }
  for (const button of sports) {
    button.onclick = async () => {
      if (opening || waiting) return;
      const provider = button.dataset.sport;
      const name = sportProviders[provider];
      opening = true;
      paint();
      status.textContent = "Ouverture de " + name + "…";
      try {
        await startSport(provider, false);
      } catch {
        opening = false;
        paint();
        status.textContent = name + " est indisponible. Tu peux te connecter par e-mail.";
      }
    };
  }
  window.addEventListener("pageshow", (event) => {
    if (event.persisted && opening) location.reload();
  });
  login.onclick = () => select(false);
  create.onclick = () => select(true);
  select(false);
  if (message) status.textContent = message;
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (send.disabled) return;
    const request = otpRequest(email.value, signup, location.origin);
    waiting = true;
    paint();
    try {
      try {
        sessionStorage.removeItem(sportKey);
        localStorage.setItem(destinationKey, destination(location.hash));
      } catch {}
      const result = JSON.parse(await backend.requestOtp(JSON.stringify(request)));
      if (
        !result.ok &&
        !(!signup && ["otp_disabled", "user_not_found", "signup_disabled"].includes(result.code))
      ) {
        status.textContent =
          result.status === 429
            ? "Trop de demandes. Réessaie dans quelques minutes."
            : ["signup_disabled", "otp_disabled"].includes(result.code)
              ? "Les inscriptions sont fermées pour le moment."
              : "Envoi impossible. Vérifie ton adresse et réessaie.";
        return;
      }
      status.textContent = signup
        ? "Vérifie tes e-mails et ouvre le lien pour terminer ton inscription."
        : "Si ton compte existe, tu vas recevoir un lien. Pour une première visite, choisis « Créer mon compte ».";
      retryAt = Date.now() + 60000;
      const timer = setInterval(() => {
        paint();
        if (Date.now() >= retryAt) clearInterval(timer);
      }, 1000);
    } finally {
      waiting = false;
      paint();
    }
  };
}

export async function requireAccount() {
  const root = document.getElementById("home");
  root.className = "hm-access";
  root.innerHTML = accessMarkup();
  root.hidden = false;
  document.body.classList.add("home-mode");
  document.body.hidden = false;
  if (globalThis.isSecureContext === false) {
    root.querySelector("form").innerHTML =
      '<p role="status">Pour protéger ton compte, ouvre le jeu en HTTPS ou sur localhost.</p>';
    return false;
  }
  const returning = accountReturn(location.search, location.hash);
  let message = "", sport;
  try {
    const init = JSON.parse(await backend.init(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY));
    if (!init.ok) throw new Error("auth");
    if (returning) {
      const payload = linkPayload(location.search, location.hash);
      let next;
      try {
        if (payload?.code || !payload) sport = JSON.parse(sessionStorage.getItem(sportKey));
        sessionStorage.removeItem(sportKey);
        if (!sport) {
          next = localStorage.getItem(destinationKey);
          localStorage.removeItem(destinationKey);
        }
      } catch {}
      history.replaceState(null, "", location.pathname + destination(sport?.next || next));
      const result = payload && JSON.parse(await backend.completeLink(JSON.stringify(payload)));
      if (!result?.ok) message = sport || payload?.code
        ? "Connexion annulée ou expirée. Réessaie ou utilise ton e-mail."
        : "Ce lien est invalide ou expiré. Demande un nouveau lien.";
    }
    const auth = currentClient().auth;
    const user = await verifiedUser(auth);
    userAccount = user;
    uid = user?.id;
    if (uid && sport?.link && sport.uid === uid && Object.hasOwn(sportProviders, sport.provider)) {
      linkMessage = sportIdentity(user, sport.provider)
        ? sportProviders[sport.provider] + " est associé à ton compte."
        : "Association non effectuée. Vérifie que le service n’est pas déjà lié à un autre compte.";
    }
    // Session changes also arrive from the tab that opened the email.
    auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION") return;
      if (uid && (event === "SIGNED_OUT" || session?.user?.id !== uid || session?.user?.is_anonymous)) lock();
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
    showForm(root, message);
  } catch {
    const status = root.querySelector("[role=status]");
    status.textContent = "Connexion indisponible. Vérifie ton réseau puis réessaie.";
    const retry = root.querySelector('[type="submit"]');
    retry.type = "button";
    retry.textContent = "Réessayer";
    retry.disabled = false;
    retry.onclick = () => location.reload();
    root.querySelector("form").onsubmit = (e) => e.preventDefault();
  }
  return false;
}
