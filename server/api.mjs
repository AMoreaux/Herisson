import { authenticate, LoginRequired } from "./session.mjs";
import { BibDenied, RaceError } from "./races.mjs";

export function api({ store, gate, push, identify = authenticate }) {
  return async function handle(req, res) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    try {
      if (
        req.method !== "POST" ||
        req.headers["content-type"] !== "application/json" ||
        (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host)
      )
        throw new RaceError("Requête refusée.");
      const auth = req.headers.authorization;
      const phone = /^Dossard ([0-9a-f]{64})$/.exec(auth || "")?.[1];
      const uid = phone ? null : await identify(auth);
      let text = "";
      req.setEncoding("utf8");
      for await (const part of req) {
        text += part;
        if (text.length > 8192) throw new RaceError("Requête trop longue.");
      }
      const body = JSON.parse(text);
      if (phone) {
        res.end(JSON.stringify(await store.forPhone(body, phone)));
        return;
      }
      if (["alerts", "push-key"].includes(body?.op)) {
        res.end(JSON.stringify(await push.handle(body, uid)));
        return;
      }
      if (body?.op === "qualify") {
        if (body.consent !== true) throw new RaceError("Confirme la lecture de tes sorties.");
        res.end(JSON.stringify(await gate.check(uid, req.headers.authorization, body.provider)));
        return;
      }
      // Never block the simulation queue on a training provider.
      const verified =
        ["create", "join"].includes(body?.op) && body.ticket && body.consent === true
          ? await gate.verify(uid, req.headers.authorization, body.ticket)
          : undefined;
      const result = await store.request(body, uid, verified);
      res.end(JSON.stringify(result));
    } catch (e) {
      res.statusCode =
        e instanceof LoginRequired || e instanceof BibDenied
          ? 401
          : e instanceof RaceError || e instanceof SyntaxError
            ? 400
            : 503;
      res.end(
        JSON.stringify({
          error: e instanceof LoginRequired || e instanceof RaceError ? e.message : "Course indisponible.",
        }),
      );
    }
  };
}
