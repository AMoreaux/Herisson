import { diagnostics } from "./diagnostics.mjs";
import { raceSeconds } from "../crates/pyren3d-viewer/race-catalog.js";
import { raceProfile } from "./sectors.mjs";
import webpush from "web-push";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { RaceError } from "./races.mjs";

export function validSubscription(sub) {
  try {
    if (
      typeof sub?.endpoint !== "string" ||
      sub.endpoint.length > 1500 ||
      typeof sub.keys?.auth !== "string" ||
      typeof sub.keys?.p256dh !== "string"
    )
      return false;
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
  if (!["key", "all"].includes(level)) return [];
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
  const { course } = raceProfile(r.route);
  const events = [];
  // The lock screen must not expose the runner’s symptoms or response.
  const scale = r.timeScale ?? 1;
  const elapsed = r.serverNow == null ? s.time : raceSeconds(r, r.serverNow);
  const promptTTL = Math.max(8, Math.ceil(120 / scale));
  // Give the scheduler a real delivery window, even for brief transitions.
  const recent = (at, seconds) => elapsed - at < Math.max(seconds, 18 * scale);
  for (const e of s.raceEvents ?? []) {
    const prompt = e.digestion ?? e.weather ?? e.injury ?? e.cramp;
    if (e.end || !prompt || prompt.decision) continue;
    // Manual decisions stay open with the episode. Keep the push itself short-lived.
    const left = prompt.deadline == null ? promptTTL : Math.floor((prompt.deadline - elapsed) / scale);
    if (left > 0) events.push(["decision" + e.id, "Une décision de course t’attend. Ouvre ton dossard.", left]);
  }
  const low = s.raceEvents?.find((e) => !e.end && e.headlamp && e.headlamp.swapAt == null);
  if (low) events.push(["lamp" + low.id, "Vérifie ton équipement sur ton dossard.", promptTTL]);
  if (!s.aid && s.m < course.aid && s.m > 0 && s.speed > 0) {
    const eta = ((course.aid - s.m) / (s.speed / 3.6) - (elapsed - s.time)) / scale;
    if (eta >= 1 && eta <= Math.max(30, 300 / scale))
      events.push(["aid", scale === 1
        ? "Ravito à moins de 5 minutes à cette allure. Vérifie ta consigne."
        : "Le ravito approche. Vérifie ta consigne.", Math.floor(eta)]);
  }
  if (recent(0, 90)) events.push(["go", "Le départ est donné !"]);
  if (course.summit > 0 && course.summit < course.m && s.summit && recent(s.summit, 120))
    events.push(["summit", "Point haut atteint. Vérifie ton effort pour la suite."]);
  if (s.m >= course.m - 1000) events.push(["last", "Dernier kilomètre ! Vérifie ton effort."]);
  if (level === "all") {
    if (s.weather?.rain && !r.weatherDecisions) events.push(["rain", "L’averse arrive. Vérifie ta veste."]);
    if (s.reserve < 25 || s.energy < 25)
      events.push(["tired", "Les réserves de ton coureur diminuent. Vérifie son effort."]);
    const pass = r.feed.find((e) => e.kind === "pass" && e.other === me.bib && recent(e.at, 60));
    if (pass) events.push(["pass" + Math.floor(pass.at / 300), "Un concurrent vient de te dépasser."]);
  }
  if (scale === 1) return events;
  return events.map(([key, text, ttl]) => [key, "×" + scale + " · " + text, ttl ?? promptTTL]);
}
function localAlerts(path) {
  const db = new DatabaseSync(path);
  db.exec(
    "CREATE TABLE IF NOT EXISTS follows(id TEXT, owner TEXT, endpoint TEXT, data TEXT, level TEXT, sent TEXT, expires INTEGER, PRIMARY KEY(id,endpoint)); CREATE TABLE IF NOT EXISTS vapid(id INTEGER PRIMARY KEY,keys TEXT)",
  );
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='races'").get())
    db.exec(`CREATE TRIGGER IF NOT EXISTS remove_race_follows AFTER DELETE ON races
      BEGIN DELETE FROM follows WHERE id=OLD.id; END`);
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
  async function deliver(subscription, id, key, text, mobile, ttl = 90) {
    // Never put credentials or a user-controlled URL in the push payload.
    await send(subscription, JSON.stringify({ id, text, key, mobile }), {
      TTL: key === "test" ? 30 : Math.min(ttl, 90),
      timeout: 6000,
      urgency: "high",
      vapidDetails: {
        ...keys,
        subject: process.env.WEB_PUSH_CONTACT || "https://pyrenees-3d.vercel.app",
      },
    });
  }
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    const begin = diagnostics && performance.now();
    try {
      for (const entry of await backend.list()) {
        const { id, owner, endpoint } = entry;
        try {
          const r = await store.readForOwner(id, owner);
          const sent = JSON.parse(entry.sent);
          const due = alertsDue(r, entry.level).filter(([key]) => !sent.includes(key));
          if (due.length) {
            const [key, text, ttl] = due[0];
            await deliver(JSON.parse(entry.data), id, key, text, owner.startsWith("phone:"), ttl);
            diagnostics?.count("push.sent");
            await backend.sent(id, owner, endpoint, [...sent, key]);
          }
          if (
            ["finished", "cancelled"].includes(r.phase) ||
            (r.me?.state && r.me.state.status !== "running") ||
            !r.me
          )
            await backend.remove(id, owner, endpoint);
        } catch (e) {
          diagnostics?.count("push.entryFailed");
          if ([404, 410].includes(e.statusCode) || e instanceof RaceError)
            await backend.remove(id, owner, endpoint);
        }
      }
    } finally {
      if (begin !== undefined) diagnostics?.sample("push.ms", performance.now() - begin);
      busy = false;
    }
  }
  const timer = backend.scheduled ? null : setInterval(() => tick().catch(() => {}), 12000);
  timer?.unref();
  return {
    tick,
    async handle({ op, id, level, subscription }, uid, phone) {
      if (typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)) throw new RaceError("Compétition invalide.");
      const test = op === "test-alert";
      if (
        (test || op === "alerts") &&
        (!validSubscription(subscription) || (!test && !["off", "all", "key"].includes(level)))
      )
        throw new RaceError("Abonnement invalide.");
      const r = test
        ? await store.reserveAlertTest(id, uid, phone)
        : phone
          ? await store.forPhone({ op: "read", id }, phone)
          : await store.request({ op: "read", id }, uid);
      if (!r.me) throw new RaceError("Dossard actif requis.");
      if (op === "push-key") return { publicKey: keys.publicKey };
      if (op === "remember-phone" && phone) return { until: r.me.phoneUntil };
      const owner = phone
        ? "phone:" + createHash("sha256").update(phone).digest("hex")
        : createHash("sha256")
            .update(id + ":" + uid)
            .digest("hex");
      const {
        endpoint,
        keys: { auth, p256dh },
      } = subscription;
      const publicKeys = { auth, p256dh };
      if (!test && level === "off") {
        await backend.remove(id, owner, endpoint);
        return {};
      }
      if (!["waiting", "live"].includes(r.phase) || (r.me.state && r.me.state.status !== "running"))
        throw new RaceError("Dossard actif requis.");
      if (test) {
        try {
          await deliver(
            { endpoint, keys: publicKeys },
            id,
            "test",
            "Test réussi. Touche cette alerte pour retrouver ton dossard.",
            !!phone,
          );
        } catch {
          throw new RaceError("Envoi refusé. Vérifie les autorisations et réessaie.");
        }
      } else {
        await backend.follow({ id, owner, endpoint, keys: publicKeys, level, start: r.start });
      }
      return phone ? { until: r.me.phoneUntil } : {};
    },
    close() {
      clearInterval(timer);
      backend.close?.();
    },
  };
}
