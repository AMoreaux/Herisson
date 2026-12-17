import { openBibAccount } from "./bib-account.js";
import { backend, currentClient } from "./auth.js";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./project.js";

let uid,
  locked = false;
const destinationKey = "pyrenees3d.login.return";
export const accountId = () => uid;

export function accountReturn(search, hash) {
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.replace(/^#/, ""));
  return (
    query.has("token_hash") ||
    ["access_token", "refresh_token"].some((key) => fragment.has(key)) ||
    ["error", "error_code"].some((key) => query.has(key) || fragment.has(key))
  );
}

export function linkPayload(search, hash) {
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.replace(/^#/, ""));
  if (["error", "error_code"].some((key) => query.has(key) || fragment.has(key))) return null;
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
  if (
    failure ||
    !user?.id ||
    user.is_anonymous ||
    !user.email_confirmed_at ||
    user.id !== data.session.user?.id
  )
    return null;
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

export function accessMarkup() {
  return `<main class="entry">
    <div class="hm-brand"><img src="assets/favicon.svg" alt="">Pyrénées 3D</div>
    <div class="entry-main">
      <div class="hm-kicker">Trail en temps réel</div>
      <h1>Rejoins la course</h1>
      <p>Prépare ton sac, retrouve tes amis et prends le départ dans les Pyrénées.</p>
      <form>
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
  let signup = false,
    waiting = false,
    retryAt = 0;
  function paint() {
    const seconds = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
    send.disabled = waiting || seconds > 0;
    login.disabled = create.disabled = email.disabled = waiting;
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
      // Only a game route may be restored, never a URL or an OAuth fragment.
      try {
        if (
          /^#(competitions|competition(\/[a-f0-9]{32}|\/nouveau\/[a-z0-9-]+)?|athlete|courses?|amis|explorer|vallee|preparer\/[a-z0-9-]+|course\/[a-z0-9-]+(\/[a-z-]+)?)$/.test(
            location.hash,
          )
        )
          localStorage.setItem(destinationKey, location.hash);
        else localStorage.removeItem(destinationKey);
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
  root.className = location.hash === "#athlete" ? "hm-access checking-athlete" : "hm-access";
  root.innerHTML = accessMarkup();
  root.hidden = false;
  document.body.classList.add("home-mode");
  document.body.hidden = false;
  if (globalThis.isSecureContext === false) {
    root.classList.remove("checking-athlete");
    root.querySelector("form").innerHTML =
      '<p role="status">Pour protéger ton compte, ouvre le jeu en HTTPS ou sur localhost.</p>';
    return false;
  }
  const returning = accountReturn(location.search, location.hash);
  let message = "";
  try {
    const init = JSON.parse(await backend.init(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY));
    if (!init.ok) throw new Error("auth");
    if (returning) {
      const payload = linkPayload(location.search, location.hash);
      const result = payload && JSON.parse(await backend.completeLink(JSON.stringify(payload)));
      let next = "";
      try {
        next = localStorage.getItem(destinationKey) || "";
        localStorage.removeItem(destinationKey);
      } catch {}
      history.replaceState(null, "", location.pathname + (/^#[a-z0-9/-]+$/.test(next) ? next : "#accueil"));
      if (!result?.ok) message = "Ce lien est invalide ou expiré. Demande un nouveau lien.";
    }
    const auth = currentClient().auth;
    const user = await verifiedUser(auth);
    uid = user?.id;
    // Session changes also arrive from the tab that opened the email.
    auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION") return;
      if (uid && (event === "SIGNED_OUT" || session?.user?.id !== uid || session?.user?.is_anonymous)) lock();
      else if (
        !uid &&
        event === "SIGNED_IN" &&
        session?.user?.email_confirmed_at &&
        !session.user.is_anonymous
      )
        location.reload();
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
  root.classList.remove("checking-athlete");
  return false;
}
