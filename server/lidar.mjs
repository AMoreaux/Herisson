// Stateless, public terrain data only. Browser input selects an indexed tile,
// never the origin, headers, byte range or an arbitrary upstream path.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const index = JSON.parse(readFileSync(new URL("./lidar-index.json", import.meta.url), "utf8"));
export const version = index.version;
export const cdnBase = "https://d32bwtbv445ml9.cloudfront.net/lidar/" + version;
export const base = "api/lidar?tile=" + version;
if (!/^[0-9a-f]{64}$/.test(version) || index.rows.length !== 79) throw Error("Invalid terrain index");
const origin = "https://github.com/AMoreaux/Herisson/releases/download/lidar-" + version.slice(0, 16);

const rows = index.rows.map((row, id) => {
  if (row.length !== 150) throw Error("Invalid terrain row");
  let total = 0;
  const tiles = row.map(([size, sha]) => {
    if (!Number.isInteger(size) || size <= 0 || size > 1_000_000 || !/^[0-9a-f]{64}$/.test(sha))
      throw Error("Invalid terrain tile");
    const start = total;
    total += size;
    return { start, size, sha };
  });
  return { url: origin + "/row-" + id + ".bin", total, tiles };
});

export function lookup(url) {
  const prefix = "/" + base;
  if (!url.startsWith(prefix)) return;
  // Some Node adapters serialize the separator as %2F.
  const suffix = url.slice(prefix.length);
  const name = suffix.startsWith("/") ? suffix.slice(1) : /^%2f/i.test(suffix) ? suffix.slice(3) : "";
  const match = /^(-?\d{1,4})_(-?\d{1,4})\.([hm])$/.exec(name);
  if (!match) return;
  const x = Number(match[1]), z = Number(match[2]), ext = match[3];
  if (name !== x + "_" + z + "." + ext || x % 256 || z % 256) return;
  const row = rows[z / 256 + 39];
  const tile = row?.tiles[(x / 256 + 37) * 2 + Number(ext === "m")];
  if (!tile) return;
  const range = tile.start + "-" + (tile.start + tile.size - 1);
  return { ...tile, range, total: row.total, url: row.url };
}

export async function readTile(tile, request = fetch) {
  const r = await request(tile.url, {
    headers: { Range: "bytes=" + tile.range, "Accept-Encoding": "identity" },
    credentials: "omit",
    signal: AbortSignal.timeout(8500),
  });
  if (r.status !== 206 || r.headers.get("content-range") !== "bytes " + tile.range + "/" + tile.total ||
      Number(r.headers.get("content-length")) !== tile.size) {
    await r.body?.cancel();
    throw Error("Unexpected terrain response");
  }
  const bytes = Buffer.from(await r.arrayBuffer());
  if (bytes.length !== tile.size || createHash("sha256").update(bytes).digest("hex") !== tile.sha)
    throw Error("Invalid terrain bytes");
  return bytes;
}

export default async function handle(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" });
    return res.end();
  }
  const tile = lookup(req.url);
  if (!tile) {
    res.writeHead(404);
    return res.end();
  }
  try {
    const bytes = await readTile(tile);
    res.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Length": bytes.length,
      "Cache-Control": "public, max-age=31536000, immutable",
      "Vercel-CDN-Cache-Control": "public, s-maxage=31536000",
    });
    res.end(req.method === "HEAD" ? undefined : bytes);
  } catch {
    // Don't cache a temporary origin failure. The viewer can retry on its own.
    res.writeHead(503);
    res.end();
  }
}
