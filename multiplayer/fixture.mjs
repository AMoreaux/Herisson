export const modules = ["worker", "session", "teams", "supplies", "passages", "terrain", "scores"].map(
  (name) => ({ type: "ESModule", path: name + ".mjs" }),
);
