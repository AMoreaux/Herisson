import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

test("les vues de l’application ne réintroduisent pas de sections repliables", () => {
  const sources = [join(import.meta.dirname, "../../tools/massif/index.html")];
  for (const dir of [".", "sports", "climbing", "catalog", "src", "../pyren3d-terrain/src"]) {
    for (const file of readdirSync(join(import.meta.dirname, dir), { recursive: dir !== ".", withFileTypes: true })) {
      if (file.isFile() && /\.(rs|html|js)$/.test(file.name)) sources.push(join(file.parentPath, file.name));
    }
  }
  const disclosure = /<(?:details|summary)(?:\s|>)|(?:createElement|create_element)\(\s*["'](?:details|summary)["']|\b(?:data-acc-toggle|rh-fold|av-fold|rh-grip|race-grip)\b/;
  const found = sources.filter(path => {
    const source = readFileSync(path, "utf8");
    return disclosure.test(source.split(/#\[cfg\(test\)\]\s*mod tests\b/)[0]);
  });
  assert.deepEqual(found, []);
});
