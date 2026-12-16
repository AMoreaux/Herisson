import webpush from "web-push";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { RaceError } from "./races.mjs";

export function validSubscription(sub) {
  try {
    const url = new URL(sub.endpoint);
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      url.hash ||
      url.pathname.length < 2
    )
      return false;
    if (
      !["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"].includes(
        url.hostname,
      ) &&
      !/^[a-z0-9.-]+\.notify\.windows\.com$/.test(url.hostname)
    )
      return false;
    return /^[\w-]{87}$/.test(sub.keys.p256dh) && /^[\w-]{22}$/.test(sub.keys.auth);
  } catch {
    return false;
  }
}
export function alertsDue(r, level) {
  const me = r.rows.find((x) => x.me),
    s = r.me?.state;
  if (!me) return [];
  if (r.phase === "cancelled") return [["cancel", "Départ annulé, il manque un deuxième coureur."]];
  if (r.phase === "waiting")
    return r.start - r.now <= 600000 ? [["soon", "Départ dans moins de 10 min. Vérifie ton sac."]] : [];
  if (!s) return [];
  if (s.status !== "running")
    return [
      [
        "result",
        s.status === "finished" ? "Ligne franchie. Découvre ton classement." : "Course terminée hors délai.",
      ],
    ];
  const events = [];
  if (s.time < 90) events.push(["go", "Le départ est donné !"]);
  if (!s.aid && s.m > 0 && s.speed > 0 && (3500 - s.m) / (s.speed / 3.6) <= 300)
    events.push(["aid", "Ravito à moins de 5 minutes à cette allure. Vérifie ta consigne."]);
  if (s.m >= 9702) events.push(["last", "Dernier kilomètre ! Vérifie ton effort."]);
  if (level === "all") {
    if (s.weather?.rain) events.push(["rain", "L’averse arrive. Vérifie ta veste."]);
    if (s.reserve < 25 || s.energy < 25)
      events.push(["tired", "Les réserves de ton coureur diminuent. Vérifie son effort."]);
    const pass = r.feed.find((e) => e.kind === "pass" && e.other === me.bib && s.time - e.at < 60);
    if (pass) events.push(["pass" + Math.floor(pass.at / 300), "Un concurrent vient de te dépasser."]);
  }
  return events;
}
function localAlerts(path) {
  const db = new DatabaseSync(path);
  db.exec(
    "CREATE TABLE IF NOT EXISTS follows(id TEXT, owner TEXT, endpoint TEXT, data TEXT, level TEXT, sent TEXT, expires INTEGER, PRIMARY KEY(id,endpoint)); CREATE TABLE IF NOT EXISTS vapid(id INTEGER PRIMARY KEY,keys TEXT)",
  );
  const key = db.prepare("SELECT keys FROM vapid WHERE id=1").get();
  const keys = key ? JSON.parse(key.keys) : webpush.generateVAPIDKeys();
  if (!key) db.prepare("INSERT INTO vapid VALUES(1,?)").run(JSON.stringify(keys));
  const remove = db.prepare("DELETE FROM follows WHERE id=? AND owner=? AND endpoint=?");
  return {
    keys,
    list() {
      db.prepare("DELETE FROM follows WHERE expires<=?").run(Date.now());
      return db.prepare("SELECT * FROM follows").all();
    },
    remove(id, owner, endpoint) {
      remove.run(id, owner, endpoint);
    },
    sent(id, owner, endpoint, sent) {
      db.prepare("UPDATE follows SET sent=? WHERE id=? AND owner=? AND endpoint=?").run(
        JSON.stringify(sent),
        id,
        owner,
        endpoint,
      );
    },
    follow({ id, owner, endpoint, keys: publicKeys, level, start }) {
      const existing = db.prepare("SELECT endpoint FROM follows WHERE id=? AND owner=?").all(id, owner);
      if (existing.length >= 4 && !existing.some((x) => x.endpoint === endpoint))
        throw new RaceError("Trop d’appareils.");
      db.prepare(
        "INSERT INTO follows VALUES(?,?,?,?,?,?,?) ON CONFLICT(id,endpoint) DO UPDATE SET level=excluded.level,data=excluded.data,owner=excluded.owner,sent=CASE WHEN follows.owner=excluded.owner THEN follows.sent ELSE excluded.sent END",
      ).run(
        id,
        owner,
        endpoint,
        JSON.stringify({ endpoint, keys: publicKeys }),
        level,
        "[]",
        start + 13 * 3600000,
      );
    },
    close() {
      db.close();
    },
  };
}

export function alerts(path, store, send = webpush.sendNotification, backend = localAlerts(path)) {
  const { keys } = backend;
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      for (const entry of await backend.list()) {
        const { id, owner, endpoint } = entry;
        try {
          const r = await store.readForOwner(id, owner);
          const sent = JSON.parse(entry.sent);
          const due = alertsDue(r, entry.level).filter(([key]) => !sent.includes(key));
          if (due.length) {
            await send(JSON.parse(entry.data), JSON.stringify({ id, text: due[0][1] }), {
              TTL: 90,
              timeout: 6000,
              vapidDetails: {
                ...keys,
                subject: process.env.WEB_PUSH_CONTACT || "https://pyrenees-3d.vercel.app",
              },
            });
            await backend.sent(id, owner, endpoint, [...sent, due[0][0]]);
          }
          if (["finished", "cancelled"].includes(r.phase) || r.me?.state?.status === "finished" || !r.me)
            await backend.remove(id, owner, endpoint);
        } catch (e) {
          if ([404, 410].includes(e.statusCode) || e instanceof RaceError)
            await backend.remove(id, owner, endpoint);
        }
      }
    } finally {
      busy = false;
    }
  }
  const timer = backend.scheduled ? null : setInterval(() => tick().catch(() => {}), 30000);
  timer?.unref();
  return {
    tick,
    async handle({ op, id, level, subscription }, uid) {
      if (op === "push-key") return { publicKey: keys.publicKey };
      if (!validSubscription(subscription) || !["off", "all", "key"].includes(level))
        throw new RaceError("Abonnement invalide.");
      if (typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)) throw new RaceError("Compétition invalide.");
      const owner = createHash("sha256")
        .update(id + ":" + uid)
        .digest("hex");
      const { endpoint, keys: publicKeys } = subscription;
      if (level === "off") {
        await backend.remove(id, owner, endpoint);
        return {};
      }
      const r = await store.request({ op: "read", id }, uid);
      if (!r.me || !["waiting", "live"].includes(r.phase)) throw new RaceError("Dossard actif requis.");
      await backend.follow({ id, owner, endpoint, keys: publicKeys, level, start: r.start });
      return {};
    },
    close() {
      clearInterval(timer);
      backend.close?.();
    },
  };
}
