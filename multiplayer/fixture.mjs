export const modules = ["worker", "session", "teams", "supplies", "passages", "daylight", "terrain", "scores"].map(
  (name) => ({ type: "ESModule", path: name + ".mjs" }),
);
modules.push({ type: "ESModule", path: "../crates/pyren3d-viewer/adventure-time.js" });
