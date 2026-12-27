import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canonicalHash, sessionTarget, courseForHash, elevationLabels, hasSavedReport, courses, hasAdventure, hero, navigation, destination, shareURL } from "./home.js";
import { localDay } from "./daily-route.js";
import { selectedRoute, matches } from "./course.js";
import { distances } from "./course-map.js";

const { routes, grid } = JSON.parse(readFileSync(new URL("./assets/home-routes.json", import.meta.url)));

test("home routes are closed loops on the relief grid with matching chart distances", () => {
  assert.equal(new Set(routes.map((r) => r.id)).size, 4);
  for (const route of routes) {
    assert.match(route.id, /^[a-z]+$/);
    assert.deepEqual(route.points[0], route.points.at(-1));
    assert.ok(
      route.points.every(([x, y, z]) => Math.max(Math.abs(x), Math.abs(y)) < grid.size / 2 && z > 0),
    );
    assert.ok(Math.abs(distances(route.points).at(-1) - route.m) < route.m * 0.01);
    assert.ok(route.start && route.dest && route.seconds > 0 && route.up > 0);
  }
});

test("the high point stays inside the elevation chart and takes priority over nearby labels", () => {
  assert.deepEqual(elevationLabels(330, 165, 44, 44, 44), {left:143, start:true, end:true});
  assert.deepEqual(elevationLabels(330, 275, 44, 44, 44), {left:253, start:true, end:false});
  assert.deepEqual(elevationLabels(330, 329, 44, 44, 44), {left:286, start:true, end:false});
  assert.deepEqual(elevationLabels(330, 3, 44, 44, 44), {left:0, start:false, end:true});
});

test("home separates adventure, stories, route selection and daily weather", () => {
  for (const route of routes) {
    const html = hero({ route, day: "2026-12-16", weather: null });
    assert.match(html, /href="#aventure".*Aventure.*Commencer/);
    assert.doesNotMatch(html, /href="#vallee"|Contemplatif|Explorer la vallée/);
    assert.match(html, /href="#vallee\/recits".*Parenthèses.*13 récits · 3 à 10 min/);
    assert.match(html, /Parenthèses.*3D requise/);
    assert.deepEqual([...html.matchAll(/<option value="(.*?)">/g)].map(m => m[1]), ["auto", "3d", "2d"]);
    assert.doesNotMatch(html, /Découverte/);
    assert.match(html, /href="#escalade".*Escalade.*Parois LiDAR jusqu’à 868 m/);
    assert.match(html, /href="#alpinisme".*Alpinisme.*En cordée/);
    assert.match(html, /href="#parapente".*Parapente.*Vol libre sur le massif/);
    assert.match(html, /href="#competitions".*Compétition<small>Voir le calendrier/);
    assert.match(html, /class="hm-prepare" href="#course".*Trail<small>Préparer ma sortie/);
    assert.match(html, /Parcours du jour/);
    assert.match(html, /aria-label="Profil altimétrique de [^"]+ · Point haut à [\d\s]+ m"/);
    assert.match(html, /m D\+ estimé au catalogue/);
    assert.ok(html.includes('href="#aventure" data-daily="' + route.id + '"'));
    assert.match(html, /data-daily="\w+"[^>]*>Voir dans Aventure<\/a>/);
    assert.match(html, /href="#course\/\w+"[^>]*>Simuler ce parcours<\/a>/);
    assert.doesNotMatch(html, /Voir la carte et le profil|Partager le parcours|Tous les itinéraires|#preparer/);
  }
  assert.deepEqual(destination("#course", false), { page: "viewer", id: undefined });
  assert.equal(destination("#course", true).page, "viewer");
  for (const mobile of [false, true]) {
    assert.deepEqual(destination("#parapente", mobile), { page: "viewer", id: undefined });
    assert.equal(sessionTarget("#explorer", "#parapente", { phase: "en-cours" }, false), "#explorer");
    for (const sport of ["escalade", "alpinisme"]) {
      assert.deepEqual(destination("#" + sport, mobile), { page: sport });
      assert.equal(sessionTarget("#explorer", "#" + sport, { phase: "en-cours" }, false), "#explorer");
    }
    for (const hash of ["#vallee", "#vallee/", "#vallee/inconnu"]) {
      assert.equal(destination(hash, mobile).page, "accueil");
      assert.equal(sessionTarget("#aventure", hash, {}, false), "#accueil");
    }
  }
  assert.equal(destination("#aventure", false).page, "viewer");
  assert.equal(destination("#aventure", true).page, "viewer");
  assert.equal(canonicalHash("#aventure/"), "#aventure");
  assert.equal(canonicalHash("#parapente/"), "#parapente");
  assert.equal(sessionTarget("#aventure", "#parapente", {}, false), "#accueil");
  assert.equal(sessionTarget("#competition/42", "#parapente", {}, true), "#accueil");
  assert.equal(destination("#explorer", false).page, "viewer");
});

test("only the current account's local adventure offers to resume", () => {
  const saved = key => key === "pyren3d.aventure.v1.camille" ? "{}" : null;
  const today = { route: routes[0], day: localDay() };
  assert.match(hero(today, hasAdventure("camille", saved)), /href="#aventure".*Aventure.*Reprendre/);
  assert.match(hero(today, hasAdventure("luc", saved)), /href="#aventure".*Aventure.*Commencer/);
  assert.equal(hasAdventure("camille", () => { throw new Error("storage denied"); }), false);
});

test("mobile opens 3D only for exploration and course links", () => {
  for (const hash of [
    "",
    "#cam=xyz",
    "#joueurs",
    "#athlete",
  ]) {
    assert.notEqual(destination(hash, true).page, "viewer");
  }
  assert.deepEqual(destination("#course/paderna", true), { page: "viewer", id: "paderna" });
  assert.equal(destination("#explorer", true).page, "viewer");
});

test("preserves viewer entry points and authentication returns on desktop", () => {
  for (const hash of [
    "#course",
    "#course/aneto",
    "#explorer",
    "#cam=1",
    "#nage",
    "#joueurs",
    "#access_token=test",
  ]) {
    assert.equal(destination(hash, false).page, "viewer");
  }
  assert.equal(destination("", false, "?token_hash=test").page, "viewer");
  assert.equal(destination("", false).page, "accueil");
  assert.equal(destination("#preparer/aneto", false).id, "aneto");
});

test("only the chosen route is shared, with no sign-in tokens or settings", () => {
  const loc = new URL("https://example.org/app/?token_hash=test#access_token=secret");
  assert.equal(shareURL(loc, routes[0]), "https://example.org/app/#course/aneto");
});

test("every shared loop opens its own preparation on desktop and mobile", () => {
  for (const route of routes) {
    const link = new URL(shareURL(new URL("https://example.org/#accueil"), route));
    for (const mobile of [false, true]) {
      assert.deepEqual(destination(link.hash, mobile), { page: "viewer", id: route.id });
    }
  }
});

test("only home and athlete remain in navigation, shared links still resolve", () => {
  for (const mobile of [true,false]) {
    assert.equal(destination("#amis",mobile).page, "competitions");
    assert.equal(destination("#competition/abc",mobile).id, "abc");
  }
  for (const page of ["accueil", "competition", "weather", "explorer", "athlete"]) {
    const header = navigation(page);
    assert.doesNotMatch(header, /href="#(?:courses|competitions)"/);
    if (page === "accueil" || page === "athlete")
      assert.ok(header.includes('href="#' + page + '" aria-current'));
    else assert.doesNotMatch(header, /aria-current/);
    assert.equal(header.match(/href="#athlete"/g).length, 1);
    assert.doesNotMatch(header, /#explorer|#amis/);
  }
});

test("the shared header includes one accessible icon-only sign-out button", () => {
  const sprite = readFileSync(new URL("./assets/navigation.svg", import.meta.url), "utf8");
  assert.match(sprite, /<symbol id="logout"/);
  for (const page of ["accueil", "courses", "competitions", "competition", "athlete"]) {
    const header = navigation(page);
    assert.equal(header.match(/data-action="logout"/g)?.length, 1);
    const button = header.match(/<button [^>]*data-action="logout"[^>]*>.*?<\/button>/)?.[0];
    assert.match(button, /aria-label="Me déconnecter"/);
    assert.match(button, /navigation\.svg#logout/);
    assert.equal(button.replace(/<[^>]+>/g, "").trim(), "");
  }
});

test("Itinéraire keeps the URL, promotes only the daily loop and links every card to weather", () => {
  assert.doesNotMatch(navigation("accueil"), /href="#(?:courses|competitions)"/);
  assert.match(navigation("accueil"), /href="#accueil" aria-current="page"/);
  const ids = routes.map(r => r.id);
  for (const id of ids) {
    const html = courses(routes, false, id, true);
    assert.equal(html.match(/Parcours du jour/g).length, 1);
    assert.equal(html.match(/class="hm-card"/g).length, routes.length);
    assert.equal(html.match(/m D\+ estimé/g).length, routes.length);
    assert.ok(html.includes('href="#course/custom"'));
    assert.equal(html.match(/href="#course\/(\w+)" class="hm-card"/)[1], id);
    assert.match(html, /class="hm-catalogue"/);
    assert.doesNotMatch(html, /#preparer|Catalogue complet/);
    for (const route of routes) {
      assert.ok(html.includes('href="#course/' + route.id + '"'));
      const file = "assets/route-" + route.id + ".webp";
      assert.ok(html.includes(file) && html.includes('data-route="' + route.id + '"'));
      assert.equal(readFileSync(new URL(file, import.meta.url)).toString("ascii", 8, 12), "WEBP");
    }
    assert.deepEqual(routes.map(r => r.id), ids);
  }
  assert.doesNotMatch(courses(routes, true, ids[0], true), /#course\/custom/);
  for (const mobile of [false, true]) {
    assert.match(courses(routes, mobile, ids[0], true), /Dernier bilan/);
    assert.doesNotMatch(courses(routes, mobile, ids[0], false), /Dernier bilan/);
    assert.equal(destination("#bilan", mobile).page, "viewer");
  }
});

test("old preparation links skip the redundant briefing, including the empty link", () => {
  assert.equal(canonicalHash("#preparer"), "#courses");
  assert.equal(canonicalHash("#preparer/"), "#courses");
  for (const mobile of [false, true]) {
    assert.equal(destination("#preparer", mobile).page, "courses");
    for (const r of routes) {
      assert.deepEqual(destination("#preparer/" + r.id, mobile), destination("#course/" + r.id, mobile));
    }
  }
  assert.equal(canonicalHash("#course/custom"), "#course/custom");
  assert.equal(canonicalHash("#course/from/position"), "#course/from/position");
  assert.equal(shareURL(new URL("https://example.org/#accueil"), routes[0], "pluie"), "https://example.org/#course/aneto/pluie");
});

test("Trail preselects the displayed daily loop at its own start", () => {
  for (const route of routes) {
    const today = { route, day: localDay(), weather: null };
    const html = hero(today);
    const hash = html.match(/class="hm-prepare" href="([^"]+)"/)[1];
    const featured = courseForHash(routes, hash, today.route.id);
    const direct = html.match(/href="(#course\/\w+)"/)[1];
    assert.deepEqual(courseForHash(routes, direct, today.route.id), featured);
    // A link opened later must still show the loop the player chose.
    assert.equal(courseForHash(routes, direct, undefined).id, route.id);
    assert.equal(featured.id, route.id);
    assert.equal(featured.daily, true);
    assert.equal(featured.start, route.start);
    const loop = { kind: "boucle", dest: route.dest, name: route.dest, m: route.m + 3 };
    const options = [
      { ...loop, kind: "aller-retour" },
      { ...loop, custom: true },
      { ...loop, dest: "Autre sommet" },
      loop,
    ];
    assert.equal(selectedRoute({ routes: options, start: route.start }, featured), loop);
    assert.equal(selectedRoute({ routes: options, start: "position" }, featured), undefined);
    assert.equal(selectedRoute({ routes: options.slice(0, -1), start: route.start }, featured), undefined);
    loop.catalogueName = featured.name;
    assert.deepEqual(matches([loop], "", route.name), [loop]);
    assert.deepEqual(matches([loop], "", route.dest), [loop]);
  }
});

test("explicit planner links take precedence over the daily suggestion", () => {
  const today = { route: routes[0], day: localDay() };
  const other = courseForHash(routes, "#course/" + routes[1].id, today.route.id);
  assert.equal(other.id, routes[1].id);
  assert.equal(other.daily, false);
  assert.deepEqual(courseForHash(routes, "#course/unknown"), { invalid: true });
  assert.equal(courseForHash(routes, "#course/aneto/pluie").id, "aneto");
  assert.equal(courseForHash(routes, "#preparer/aneto").id, "aneto");
  assert.equal(courseForHash(routes, "#course"), null);
  for (const hash of ["#course/custom", "#course/from/position"]) {
    assert.equal(courseForHash(routes, hash, today.route.id), null);
  }
});

test("the menu is the only bridge between exploration, routes and live races", () => {
  for (const hash of ["#course", "#course/from/position", "#preparer/aneto", "#competition/42"]) {
    assert.equal(sessionTarget("#vallee", hash, {}, false), "#accueil");
    assert.equal(sessionTarget("#explorer", hash, {}, false), "#accueil");
    assert.equal(sessionTarget("#aventure", hash, {}, false), "#accueil");
    assert.equal(sessionTarget("#accueil", hash, {}, false), hash);
  }
  for (const run of [{phase:"en-cours"}, {phase:"pause"}, {guardOpen:true}, {bilanOpen:true}]) {
    for (const hash of ["#vallee", "#aventure", "#accueil", "#course", "#competition/42"])
      assert.equal(sessionTarget("#explorer", hash, run, false), "#explorer");
  }
  for (const hash of ["#vallee", "#explorer", "#joueurs"]) {
    assert.equal(sessionTarget(hash, "#aventure", {}, false), "#accueil");
    assert.equal(sessionTarget("#aventure", hash, {}, false), "#accueil");
  }
  assert.equal(sessionTarget("#accueil", "#aventure", {}, false), "#aventure");
  assert.equal(sessionTarget("#competition/42", "#aventure", {}, true), "#accueil");
  assert.equal(sessionTarget("#competition/42", "#vallee", {}, true), "#accueil");
  assert.equal(sessionTarget("#competition/42", "#competitions", {}, true), "#competitions");
  assert.equal(sessionTarget("#explorer", "#accueil", {}, false), "#accueil");
  assert.equal(sessionTarget("#courses", "#course", {}, false), "#course");
});

test("last report belongs to the active account and does not require the viewer", () => {
  const read = key => key === "pyren3d.sortie.bilan.v1.alix" ? "{}" : null;
  assert.equal(hasSavedReport("alix", read), true);
  assert.equal(hasSavedReport("alex", read), false);
  assert.equal(hasSavedReport(null, read), false);
  assert.equal(hasSavedReport("alix", () => { throw Error("blocked"); }), false);
});

test("the story menu and the firefly deep link stay in the viewer on both layouts", () => {
  assert.equal(canonicalHash("#vallee/vent"), "#vallee/luciole");
  for (const mobile of [true, false]) {
    for (const hash of ["#vallee/recits", "#vallee/luciole"]) {
      assert.equal(destination(hash, mobile).page, "viewer");
      assert.equal(sessionTarget("#vallee/songe", hash, {}, false), hash);
    }
  }
});

test("each retired story returns to the complete story list", async () => {
  const { stories } = await import("./parentheses.js");
  for (const id of ["etoiles", "aube", "retour", "souffle"]) {
    assert.equal(canonicalHash("#vallee/" + id), "#vallee/recits");
    assert.equal(stories.some(s => s.id === id), false);
  }
  assert.equal(new Set(stories.map(s => s.id)).size, 13);
  assert.ok(stories.some(s => s.minutes === 10));
});

test("the first 3D frame names the destination without displaying URL input", async () => {
  const { worldTitle } = await import("./home.js");
  assert.equal(worldTitle("#vallee/recits"), "Parenthèses");
  assert.equal(worldTitle("#vallee/lac"), "Le lac à l’envers");
  assert.equal(worldTitle("#vallee"), "La Maladeta");
  assert.equal(worldTitle("#aventure"), "Aventure");
  assert.equal(worldTitle("#course"), "Trail");
  assert.equal(worldTitle("#course/aneto"), "Trail");
  assert.equal(worldTitle("#bilan"), "Bilan de la sortie");
  assert.equal(worldTitle("#vallee/inconnu"), "La Maladeta");
});
