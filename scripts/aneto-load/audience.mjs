import { RealtimeClient } from "@supabase/realtime-js";
import { setTimeout as wait } from "node:timers/promises";
import { screen } from "./metrics.mjs";

export async function subscribe(key, user, race, bib) {
  const view = screen(race.id, bib);
  const client = new RealtimeClient("ws://127.0.0.1:57421/realtime/v1", { params: { apikey: key } });
  let fault;
  try {
    await client.setAuth(user.token);
    await new Promise((resolve, reject) => {
      client.channel(race.stream, { config: { private: true } })
        .on("broadcast", { event: "frame" }, ({ payload }) => {
          try {
            view.receive(payload, Date.now());
          } catch (error) {
            fault = error;
          }
        })
        .subscribe(status => {
          if (status === "SUBSCRIBED") return resolve();
          fault = Error("Realtime subscription " + status);
          reject(fault);
        }, 10000);
    });
    return {
      async age(since, version, revision, deadline) {
        while (!fault) {
          const age = view.age(since, version, revision);
          if (age !== undefined) return age;
          if (Date.now() >= deadline) break;
          await wait(20);
        }
        throw fault ?? Error("Missing Realtime frame");
      },
      close: () => client.disconnect(),
    };
  } catch (error) {
    client.disconnect();
    throw error;
  }
}
