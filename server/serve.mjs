import { diagnostics } from "./diagnostics.mjs";
import { createServer } from "node:http";
import { createReadStream, readFileSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { resolve, extname, sep } from "node:path";
import { api } from "./api.mjs";
import { races } from "./races.mjs";

import { alerts } from "./alerts.mjs";
import { qualifications } from "./qualification.mjs";
const gate = qualifications();
const root = realpathSync("crates/pyren3d-viewer/dist");
const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 4823);
mkdirSync("data", { recursive: true });
process.umask(0o077);
const store = races(process.env.RACE_DB || "data/aneto.sqlite");
const push = alerts(process.env.RACE_DB || "data/aneto.sqlite", store);
const simulation = setInterval(() => {
  store.tick().catch(() => console.warn("Simulation de compétition reportée au prochain cycle."));
}, 6000);
const handle = api({ store, gate, push });
const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
};
const server = createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.url === "/api/competition" || req.url === "/api/aneto") {
    return handle(req, res);
  }
  try {
    if (!["GET", "HEAD"].includes(req.method)) throw Error();
    const path = decodeURIComponent(new URL(req.url, "http://local").pathname);
    if (/^\/admin\/analytics\/?$/.test(path)) {
      res.writeHead(307, { Location: "/?admin=analytics" }).end();
      return;
    }
    const file = realpathSync(resolve(root, path === "/" ? "index.html" : "." + path));
    if (!file.startsWith(root + sep) || !statSync(file).isFile()) throw Error();
    res.setHeader("Content-Type", mime[extname(file)] || "application/octet-stream");
    // The static viewer remains usable without the private race service.
    if (file === resolve(root, "index.html")) {
      res.setHeader("Cache-Control", "no-store");
      res.end(readFileSync(file, "utf8").replace("<head>", '<head><meta name="competition-server" content="1">'));
      return;
    }
    createReadStream(file)
      .on("error", () => res.destroy())
      .pipe(res);
  } catch {
    res.writeHead(404).end();
  }
});
server.on("close", () => {
  clearInterval(simulation);
  push.close();
  store.close();
  diagnostics?.flush();
});
server.listen(port, host, () => console.log("Compétition http://" + host + ":" + port + "/#competition"));
