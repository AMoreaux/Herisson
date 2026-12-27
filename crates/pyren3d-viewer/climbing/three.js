// Node and standalone bundles resolve the npm entry point. Trunk replaces
// this bridge with the same ESM build for browsers without an import map.
export * from "three";
