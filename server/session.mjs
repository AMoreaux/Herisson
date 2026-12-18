import { createHash } from "node:crypto";
import { member, SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "../crates/pyren3d-viewer/project.js";

export class LoginRequired extends Error {
  constructor() {
    super("Connecte-toi à Pyrénées 3D pour accéder à la course.");
  }
}

// A live race polls frequently. Cache only a digest and the verified identity,
// never the bearer credential. A refresh produces a new cache key.
export function verifier(request = fetch, clock = Date.now) {
  const verified = new Map();
  return async (header, registering = false) => {
    const match = /^Bearer ([\w-]+\.([\w-]+)\.[\w-]+)$/.exec(header || "");
    if (!match) throw new LoginRequired();
    const hash = createHash("sha256").update(match[1]).digest("hex");
    const cached = verified.get(hash);
    // Registration must see a rename immediately, even with an older token.
    if (!registering && cached?.until > clock()) return { uid: cached.uid };
    const response = await request(SUPABASE_URL + "/auth/v1/user", {
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: header },
      signal: AbortSignal.timeout(6000),
      redirect: "error",
    });
    if (response.status === 429 || response.status >= 500) throw new Error("Auth unavailable");
    if (!response.ok) throw new LoginRequired();
    const user = await response.json();
    if (!member(user)) throw new LoginRequired();
    // Only read the expiration after Supabase has verified this exact token.
    let expires;
    try {
      expires = JSON.parse(Buffer.from(match[2], "base64url").toString()).exp * 1000;
    } catch {
      throw new LoginRequired();
    }
    const now = clock();
    if (!Number.isFinite(expires) || expires <= now) throw new LoginRequired();
    if (verified.size >= 512) verified.delete(verified.keys().next().value);
    verified.set(hash, { uid: user.id, until: Math.min(now + 15000, expires) });
    return { uid: user.id, name: user.user_metadata?.pyrenees3d_bib?.name };
  };
}

export const authenticate = verifier();
