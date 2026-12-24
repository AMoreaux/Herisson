import { createHmac } from "node:crypto";

export function competitionJournal({ endpoint, secret }, request = fetch) {
  if (!/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(endpoint) || !/^[a-f0-9]{64}$/.test(secret))
    throw Error("Configuration Cloudflare de compétition invalide.");
  const sign = text => createHmac("sha256", secret).update(text).digest("hex");
  return {
    stream(id, owner) {
      // Stable within a time window so refreshing the same snapshot won't
      // continuously reconnect. The capability never appears in URLs.
      const period = 5 * 60000;
      const expires = (Math.floor(Date.now() / period) + 2) * period;
      const scope = [id, owner ?? "public", expires].join(".");
      return { url: endpoint.replace("https:", "wss:") + "/live", ticket: scope + "." + sign("live:" + scope) };
    },
    async call(op, payload = {}) {
      const response = await request(endpoint + "/journal", {
        method: "POST",
        headers: { authorization: "Bearer " + secret, "content-type": "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(12000),
        body: JSON.stringify({ op, payload }),
      });
      if (!response.ok) throw Error("Journal de compétition indisponible.");
      return response.json();
    },
  };
}
