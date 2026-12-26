import { diagnostics } from "./diagnostics.mjs";
import { authenticate, LoginRequired } from "./session.mjs";
import { createHash } from "node:crypto";
import { BibDenied, InvalidStart, RaceError, RaceGone } from "./races.mjs";
import { adventure } from "./adventure.mjs";

// Pin the verified Supabase account. Display names and race ownership confer no rights.
const deletionAccount = "1ce8806265dcc2a87fe6492761608aa109fa850a407e2e5d0f405cb171690c21";

export function api({ store, gate, push, identify = authenticate, deletionDigest = deletionAccount }) {
  const canDelete = (uid) =>
    typeof uid === "string" && !!uid && createHash("sha256").update(uid).digest("hex") === deletionDigest;
  return async function handle(req, res) {
    if (req.headers["x-aventure"] === "1") return adventure(req, res);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    const begin = diagnostics && performance.now();
    let verified, op;
    function end(text) {
      res.end(text);
      if (begin !== undefined)
        diagnostics?.http(op, res.statusCode, performance.now() - begin, Buffer.byteLength(text ?? ""));
    }
    try {
      if (
        req.method !== "POST" ||
        req.headers["content-type"] !== "application/json" ||
        (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host)
      )
        throw new RaceError("Requête refusée.");
      const auth = req.headers.authorization;
      let phone = /^Dossard ([0-9a-f]{64})$/.exec(auth || "")?.[1];
      const resume = auth === "Dossard appareil";
      let text = "";
      req.setEncoding("utf8");
      for await (const part of req) {
        text += part;
        if (text.length > 8192) throw new RaceError("Requête trop longue.");
      }
      const body = JSON.parse(text);
      op = body?.op;
      const registering = body?.op === "join" ||
        (body?.op === "create" && (body.plan !== undefined || body.name !== undefined));
      const { uid, name } = phone || resume ? { uid: null } : await identify(auth, registering);
      // Pairing is gated here. Delegated devices keep the existing single-bib
      // scope, and owners can always revoke a device after disconnecting.
      if (!phone && !resume && !uid) throw new LoginRequired();
      if (uid && op !== "unpair") {
        const linked = await gate.connected(auth);
        if (op === "sport-access") {
          end(JSON.stringify({ linked }));
          return;
        }
        if (!linked) {
          res.statusCode = 403;
          end(JSON.stringify({ sportRequired: true, error: "Relie Strava ou COROS dans Athlète pour accéder aux compétitions." }));
          return;
        }
      }
      if (registering && uid && (!name || name !== body.name))
        throw new RaceError("Vérifie ton pseudo dans la fiche Athlète avant de t’inscrire.");
      const id = body?.id;
      const legacy = req.url?.split("?")[0] === "/api/aneto" ||
        (resume && (req.headers.cookie ?? "").includes("__Secure-aneto-" + id + "="));
      const cookie = (legacy ? "__Secure-aneto-" : "__Secure-competition-") + id;
      const remember = (until) => {
        const age = Math.max(0, Math.min(86400, Math.floor((until - Date.now()) / 1000)));
        res.setHeader(
          "Set-Cookie",
          cookie +
            "=" +
            (age ? phone : "") +
            "; Max-Age=" +
            age +
            "; Path=" + (legacy ? "/api/aneto" : "/api/competition") + "; Secure; HttpOnly; SameSite=Strict",
        );
      };
      if (resume) {
        if (!/^[a-f0-9]{32}$/.test(id) || body.op === "scan") throw new BibDenied();
        phone = (req.headers.cookie || "")
          .split(/;\s*/)
          .find((c) => c.startsWith(cookie + "="))
          ?.slice(cookie.length + 1);
        if (!/^[a-f0-9]{64}$/.test(phone)) throw new BibDenied();
      }
      if (
        push &&
        (["alerts", "push-key", "test-alert"].includes(body?.op) || (phone && body?.op === "remember-phone"))
      ) {
        const result = await push.handle(body, uid, phone);
        if (phone && result.until) remember(result.until);
        end(JSON.stringify(result));
        return;
      }
      if (phone) {
        const result = await store.forPhone(body, phone);
        if (body.op === "unpair") remember(0);
        end(JSON.stringify(result));
        return;
      }
      if (body?.op === "delete") {
        if (!canDelete(uid)) {
          res.statusCode = 403;
          end(JSON.stringify({ error: "Suppression non autorisée." }));
          return;
        }
        await store.remove(id);
        end(JSON.stringify({ deleted: true }));
        return;
      }
      if (body?.op === "qualify") {
        if (body.consent !== true) throw new RaceError("Confirme la lecture de tes sorties.");
        end(JSON.stringify(await gate.check(uid, req.headers.authorization, body.provider)));
        return;
      }
      // Reject a bad time before consuming the single-use grant. The store
      // checks again after the network round trip in case the start passed.
      if (body?.op === "create") store.checkStart(body.start);
      verified =
        ["create", "join"].includes(body?.op) && body.ticket && body.consent === true
          ? await gate.verify(uid, req.headers.authorization, body.ticket)
          : undefined;
      const result = await store.request(body, uid, verified);
      if (body.op === "list" && canDelete(uid)) result.canDelete = true;
      end(JSON.stringify(result));
    } catch (e) {
      res.statusCode =
        e instanceof LoginRequired || e instanceof BibDenied
          ? 401
          : e instanceof RaceError || e instanceof SyntaxError
            ? 400
            : 503;
      end(
        JSON.stringify({
          ...(e instanceof RaceGone && { gone: true }),
          ...(e instanceof InvalidStart && { field: "start", ticketUnused: !verified }),
          error: e instanceof LoginRequired || e instanceof RaceError ? e.message : "Course indisponible.",
        }),
      );
    }
  };
}
