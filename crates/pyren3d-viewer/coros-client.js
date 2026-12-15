// Public OAuth client. Only the public registration id survives the import.
// COROS uses regional issuers and a stateless MCP tools/call endpoint.
const issuers = new Set([
  "https://mcp.coros.com",
  "https://mcpeu.coros.com",
  "https://mcpus.coros.com",
  "https://mcpcn.coros.com",
]);
const scope = "openid mcp.tools";
const readTools = new Set([
  "queryUserInfo",
  "queryFitnessAssessmentOverview",
  "queryRestingHeartRate",
  "querySportRecords",
  "queryActivityLapData",
]);

export class CorosError extends Error {}
const encode = (bytes) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
const nonce = () => encode(crypto.getRandomValues(new Uint8Array(32)));

async function request(url, signal, options) {
  const res = await fetch(url, {
    ...options,
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    redirect: "error",
  });
  if (res.status === 429) throw new CorosError("Trop de demandes. Réessayez dans quelques minutes.");
  if (!res.ok) throw new CorosError("COROS n’a pas pu répondre. Relancez la connexion.");
  return res;
}

export async function register(signal, redirect) {
  const metadata = await (
    await request("https://mcp.coros.com/.well-known/oauth-protected-resource/mcp", signal)
  ).json();
  const issuer = metadata.authorization_servers?.[0];
  if (!issuers.has(issuer) || metadata.resource !== issuer + "/mcp")
    throw new CorosError("Serveur COROS non reconnu.");
  const key = "pyren3d.coros.client:" + issuer + ":" + redirect;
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
        grant_types: ["authorization_code"],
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

export async function connect(signal, status) {
  const popup = window.open("about:blank", "_blank", "popup,width=560,height=760");
  if (!popup) throw new CorosError("Autorisez les fenêtres contextuelles pour connecter COROS.");
  try {
    popup.opener = null;
    popup.document.title = "Connexion COROS";
    popup.document.body.textContent = "Ouverture de COROS…";
    const redirect = new URL("coros-return.html", location.href).href;
    const { client, issuer, key } = await register(signal, redirect);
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

export function parseResponse(raw, id) {
  const messages = raw.trim().startsWith("{")
    ? [raw]
    : raw.split(/\r?\n\r?\n/).map((group) =>
        group
          .split(/\r?\n/)
          .filter((s) => s.startsWith("data:"))
          .map((s) => s.slice(5))
          .join("\n"),
      );
  for (const msg of messages) {
    if (!msg.trim() || msg.trim() === "[DONE]") continue;
    const rpc = JSON.parse(msg);
    if (rpc.id !== id) continue;
    if (rpc.error || !rpc.result || rpc.result.isError) break;
    let value =
      rpc.result.content
        ?.filter((c) => c.type === "text")
        .map((c) => c.text)
        .join("\n") || rpc.result.structuredContent;
    for (let i = 0; i < 2 && typeof value === "string" && /^\s*["{\[]/.test(value); i++) {
      try {
        value = JSON.parse(value);
      } catch {
        break;
      }
    }
    return value;
  }
  throw new CorosError("Données COROS indisponibles.");
}

export function reader(issuer, token, signal) {
  if (!issuers.has(issuer)) throw new CorosError("Serveur COROS non reconnu.");
  let sequence = 0;
  return async (name, args = {}) => {
    if (!readTools.has(name)) throw new CorosError("Opération COROS non autorisée.");
    const id = ++sequence;
    const response = await request(issuer + "/mcp", signal, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });
    return parseResponse(await response.text(), id);
  };
}
