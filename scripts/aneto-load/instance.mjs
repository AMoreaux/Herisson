// One HTTP process per replica, with its own room queues, caches and Rust
// workers. Only the local sandbox serves the production RPC contract.
import { createServer } from "node:http";
import { sandbox } from "./sandbox.mjs";
import { production } from "../../server/cloud.mjs";
import { LoginRequired } from "../../server/session.mjs";

const { secret, users, rpc } = sandbox();
const setupClock = Number(process.argv[2]);
const service = production({
  secret, vapid: { privateKey: "unused", publicKey: "unused" },
}, async (op, payload) => {
  const result = await rpc(op, payload);
  if (op === "live_claim") process.send({ ids: result.map(r => r.room.id) });
  return result;
}, {
  clock: setupClock ? () => setupClock : Date.now,
  // Local identities, without an OAuth or push provider.
  sport: async () => Response.json({ link: "fixture" }),
  identify(auth) {
    const i = users.findIndex(u => auth === "Bearer " + u.token);
    if (i < 0) throw new LoginRequired();
    return { uid: users[i].uid, name: "Runner" + i };
  },
  send() { throw Error("Push disabled in the sandbox"); },
});
const server = createServer(service.handle);
server.listen(0, "127.0.0.1", () => process.send({ port: server.address().port }));
process.on("disconnect", () => {
  server.close();
  server.closeAllConnections();
  service.close();
});
