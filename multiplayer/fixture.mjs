export const modules = ["worker", "session", "teams", "supplies", "passages", "daylight", "terrain", "scores"].map(
  (name) => ({ type: "ESModule", path: name + ".mjs" }),
);
