// Run only after competition-freeze.sql. psql uses the operator's PG* settings.
// Never write private payloads, subscriptions, or credentials to disk or logs.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { competitionJournal } from "../server/competition-cloud.mjs";

if (process.argv[2] !== "--import-frozen" || !process.env.PGHOST)
  throw Error("Précise PGHOST et --import-frozen pour transférer le journal arrêté.");
const rpc = competitionJournal({
  endpoint: process.env.COMPETITION_ENDPOINT,
  secret: process.env.COMPETITION_SECRET,
}).call;
let snapshot;
try {
  const data = execFileSync("psql", ["-XqAt", "-v", "ON_ERROR_STOP=1"], {
    input: readFileSync(new URL("./competition-export.sql", import.meta.url)),
    encoding: "utf8", maxBuffer: 16 * 1024 * 1024, stdio: ["pipe", "pipe", "ignore"],
    env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("PG") || ["PATH", "HOME"].includes(k))),
  });
  snapshot = JSON.parse(data);
} catch {
  throw Error("Export impossible. Vérifie la connexion, la suspension des tâches et la taille du journal.");
}
if (!await rpc("seed", snapshot)) throw Error("Un autre journal existe déjà. Aucun écrasement.");
const directory = await rpc("directory");
if (directory.length !== snapshot.races.length) throw Error("Nombre de courses inattendu.");
for (const { room, version } of snapshot.races) {
  const row = await rpc("live_load", { id: room.id });
  if (row?.version !== version || !isDeepStrictEqual(row.room, room)) throw Error("Course importée différente.");
}
console.log("Transfert vérifié", { courses: directory.length, alertes: snapshot.alerts.length, tickets: snapshot.tickets.length });
