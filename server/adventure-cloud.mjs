// The first admission is the only time an expedition needs the account service.
// The replay endpoint is private to the Durable Object. Its reply contains the
// engine checkpoint, which must never reach an untrusted browser.
import { timingSafeEqual } from "node:crypto";
import { authenticate } from "./session.mjs";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "../crates/pyren3d-viewer/project.js";

export function internalReplay(header, secret = process.env.AVENTURE_EDGE_SECRET) {
  return (
    /^[a-f0-9]{64}$/.test(secret ?? "") &&
    typeof header === "string" &&
    /^[a-f0-9]{64}$/.test(header) &&
    timingSafeEqual(Buffer.from(header), Buffer.from(secret))
  );
}

export async function admission(
  token,
  owner,
  {
    endpoint = process.env.AVENTURE_EDGE_URL,
    secret = process.env.AVENTURE_EDGE_SECRET,
    identify = authenticate,
    request = fetch,
    readVerified,
  } = {},
) {
  if (!internalReplay(secret, secret) || !/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(endpoint))
    throw Error();
  const { uid } = await identify(token);
  if (!uid || uid !== owner) throw Error();
  const send = async (url, headers, body) => {
    const response = await request(url, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw Error();
    return response.json();
  };
  const open = (seed, live) =>
    send(endpoint + "/v2/open", { authorization: "Bearer " + secret }, { owner, seed, live });
  let session = await open();
  if (session.importRequired) {
    // Read the original bytes verbatim, including the 64-bit random seeds.
    // Never initialize an empty slot when the legacy store is unavailable.
    const save = await send(
      SUPABASE_URL + "/rest/v1/rpc/adventure_sync",
      { apikey: SUPABASE_PUBLISHABLE_KEY, authorization: token },
      { p_owner: owner },
    );
    let live;
    const account = save.revision > 0 ? JSON.parse(save.payload) : null;
    if (account?.avatar?.id) {
      // A loan still belongs to the old party. Never import just one side.
      if (account.pack?.loan) throw Error();
      const checkpoint = await readVerified(token, {
        p_owner: owner,
        p_avatar: account.avatar.id,
        p_write: null,
      });
      if (checkpoint.error || !Number.isSafeInteger(checkpoint.revision)) throw Error();
      if (checkpoint.revision > 0) {
        const { revision, nonce, display, accepted, at, credit, previous, inventory, ticket } = checkpoint;
        if (!previous || !display || !inventory || inventory.loan) throw Error();
        live = { revision, nonce, display, accepted, at, credit, previous, inventory, ticket };
      }
    }
    session = await open(save, live);
  }
  if (!session.token || !session.expires) throw Error();
  return { endpoint, token: session.token, expires: session.expires, owner };
}

export async function replayOrder(verify, { body, row }) {
  // The host never commits. The object compares the captured revision, team
  // epoch and inventory before atomically accepting this proposal.
  let proposal;
  const started = performance.now();
  const run = verify({
    identify: async () => ({ uid: body.owner }),
    exchange: async (_, { p_write: write }) => {
      if (!write) return { ...row, now: row.now + Math.floor(performance.now() - started) };
      proposal = write;
      return { revision: row.revision + 1, display: write.display };
    },
  });
  await run(null, body);
  if (!proposal) throw Error();
  return proposal;
}
