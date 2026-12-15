import { issuers, reader, request, CorosError } from "../../supabase/functions/_shared/coros/data.js";
const basicScope = "openid mcp.tools";
const persistentScope = "openid offline_access mcp.tools";
const encode = (bytes) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
const nonce = () => encode(crypto.getRandomValues(new Uint8Array(32)));

export async function register(signal, redirect, persistent = false) {
  const scope = persistent ? persistentScope : basicScope;
  const metadata = await (
    await request("https://mcp.coros.com/.well-known/oauth-protected-resource/mcp", signal)
  ).json();
  const issuer = metadata.authorization_servers?.[0];
  if (!issuers.has(issuer) || metadata.resource !== issuer + "/mcp")
    throw new CorosError("Serveur COROS non reconnu.");
  const key =
    (persistent ? "pyren3d.coros.offline:" : "pyren3d.coros.client:") + issuer + ":" + redirect;
  let client;
  try {
    client = localStorage.getItem(key);
  } catch {
    /* private browsing */
  }
  if (!client) {
    const res = await request(issuer + "/connect/register", signal, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Pyrénées 3D",
        redirect_uris: [redirect],
        grant_types: persistent ? ["authorization_code", "refresh_token"] : ["authorization_code"],
        response_types: ["code"],
        scope,
        token_endpoint_auth_method: "none",
      }),
    });
    client = (await res.json()).client_id;
    if (typeof client !== "string" || !client)
      throw new CorosError("Inscription de l’application refusée par COROS.");
    try {
      localStorage.setItem(key, client);
    } catch {
      /* session only */
    }
  }
  return { client, issuer, key };
}

function waitForCode(popup, url, issuer, state, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const channel = new BroadcastChannel("pyren3d.coros." + state);
    const cancel = () => finish(null, "Connexion annulée.");
    const timeout = setTimeout(() => finish(null, "Autorisation expirée. Réessayez."), 300000);
    const check = setInterval(() => {
      if (popup.closed) cancel();
    }, 1000);
    function finish(code, message) {
      channel.close();
      clearTimeout(timeout);
      clearInterval(check);
      signal.removeEventListener("abort", cancel);
      if (code) resolve(code);
      else reject(new CorosError(message));
    }
    channel.onmessage = ({ data }) => {
      if (data?.state !== state || (data.issuer && data.issuer !== issuer)) return;
      if (data.error || typeof data.code !== "string" || !data.code)
        finish(null, "Accès refusé ou annulé.");
      else finish(data.code);
    };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      popup.location.replace(url);
    } catch {
      cancel();
    }
  });
}

export async function connect(signal, status, link) {
  const scope = link ? persistentScope : basicScope;
  const popup = window.open("about:blank", "_blank", "popup,width=560,height=760");
  if (!popup) throw new CorosError("Autorisez les fenêtres contextuelles pour connecter COROS.");
  try {
    popup.opener = null;
    popup.document.title = "Connexion COROS";
    popup.document.body.textContent = "Ouverture de COROS…";
    const redirect = new URL("coros-return.html", location.href).href;
    const { client, issuer, key } = await register(signal, redirect, !!link);
    const state = nonce(),
      verifier = nonce();
    const challenge = encode(
      new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))),
    );
    const common = { client_id: client, redirect_uri: redirect, resource: issuer + "/mcp" };
    const query = new URLSearchParams({
      ...common,
      response_type: "code",
      scope,
      code_challenge: challenge,
      code_challenge_method: "S256",
      state,
    });
    status("Autorisez Pyrénées 3D dans la fenêtre COROS.");
    const code = await waitForCode(popup, issuer + "/oauth2/authorize?" + query, issuer, state, signal);
    status("Lecture du profil et des sorties…");
    let result;
    try {
      signal.throwIfAborted();
      if (link) return await link({ issuer, client, code, verifier });
      const response = await request(issuer + "/oauth2/token", signal, {
        method: "POST",
        body: new URLSearchParams({
          ...common,
          grant_type: "authorization_code",
          code,
          code_verifier: verifier,
        }),
      });
      result = await response.json();
    } catch (error) {
      try {
        localStorage.removeItem(key);
      } catch {
        /* private browsing */
      }
      throw error;
    }
    if (!result.access_token) throw new CorosError("Autorisation COROS incomplète.");
    return reader(issuer, result.access_token, signal);
  } finally {
    // The isolated COROS page has no opener. Only close our own same-origin
    // windows here. The callback also closes itself after returning the code.
    try {
      if (!popup.closed && popup.document) popup.close();
    } catch {
      // The user cancelled while the external login page was still open.
    }
  }
}
