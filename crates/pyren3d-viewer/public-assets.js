// The server, local builds and old pages use the original relative paths.
const manifest = globalThis.document?.getElementById?.("public-assets")?.textContent;
const assets = manifest ? JSON.parse(manifest) : null;

export function assetUrl(path, urls = assets) {
  if (!urls) return path;
  const file = path.split("?")[0].replace(/^\//, "");
  if (urls.tiles && /^tiles\/[0-9]+\/[0-9]+\/[0-9]+\.u16$/.test(file))
    return urls.tiles + file;
  return Object.hasOwn(urls, file) ? urls[file] : path;
}
