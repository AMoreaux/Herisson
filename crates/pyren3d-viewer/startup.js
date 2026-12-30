import { startLanguage } from "./language.js";
import { assetUrl } from "./public-assets.js";
import { bindBatterySaver } from "./mobile.js";
import { startFrames } from "./course-pip.js";
import { bibRoute, openBib, scanBib } from "./race-phone.js";
import { currentClient } from "./auth.js";
import { startAnalytics, watchWorld } from "./analytics.js";
import { accountId, offlineOwner, requireAccount } from "./access.js";
export { accountReturn } from "./access.js";
import { setupApp, appAction } from "./pwa.js";
import { mountHome, mountLocalAdventure } from "./home.js";
import { forgetSolo } from "./solo-recovery.js";

// Device signals stay stable across window resizing and landscape rotation.
export function isMobileDevice({ userAgent, userAgentData, maxTouchPoints }, touchOnly) {
  if (userAgentData?.mobile || userAgentData?.platform === "Android") return true;
  if (/Android|iPhone|iPad|iPod|Mobile|Tablet|Silk\//i.test(userAgent)) return true;
  // iPadOS can request desktop pages and identify itself as a Mac.
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return true;
  return touchOnly && maxTouchPoints > 0 && !/Windows|CrOS/i.test(userAgent);
}

export async function start(jsUrl, wasmUrl) {
  window.addEventListener("solo-forget", () => forgetSolo(accountId()).catch(() => {}));
  try {
    await startLanguage();
    await boot(jsUrl, wasmUrl);
  } finally {
    delete document.documentElement.dataset.launch;
  }
}

async function boot(jsUrl, wasmUrl) {
  const mobile = isMobileDevice(navigator, matchMedia("(pointer: coarse) and (hover: none)").matches);
  const installed = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  if (location.search === "?visiteur=aventure") return location.replace("/#accueil");
  if (/^\?aventure=[a-f0-9]{24}$/.test(location.search)) {
    const owner = offlineOwner();
    if (!owner || location.hash !== "#aventure") return location.replace("/#accueil");
    const body = document.body;
    body.dataset.adventureOnly = "";
    body.dataset.account = owner;
    const check = () => {
      if (offlineOwner() === owner) return;
      body.hidden = true;
      window.dispatchEvent(new Event("adventure-locked"));
      location.replace("/#accueil");
    };
    window.addEventListener("storage", check);
    window.addEventListener("pageshow", check);
    try {
      if (mobile) (await import("./mobile.js")).installMobile();
      await mountLocalAdventure(() => loadViewer(jsUrl, wasmUrl, false, true));
    } catch {
      const fatal = document.getElementById("fatal");
      fatal.querySelector("p").textContent = "Reprise impossible. Reconnecte-toi pour retrouver ta partie.";
      const back = document.createElement("a");
      back.href = "/#accueil";
      back.textContent = "Retour à l’accueil";
      fatal.querySelector("p").append(" ", back);
      body.hidden = false;
      fatal.hidden = false;
    }
    return;
  }
  if (mobile || installed) setupApp();
  const bib = bibRoute(location.hash);
  if (bib) {
    const { competition } = await import("./competition.js");
    return openBib(bib, competition);
  }
  if (!(await requireAccount())) {
    if (mobile) appAction(document.querySelector(".entry .hm-brand"));
    const scan = document.querySelector("[data-scan-bib]");
    if (scan) {
      scan.disabled = false;
      scan.onclick = scanBib;
    }
    return;
  }
  try {
    if (location.search === "?admin=analytics") {
      const { mountDashboard } = await import("./analytics-dashboard.js");
      return await mountDashboard(document.getElementById("home"), currentClient(), undefined, accountId());
    }
    startAnalytics(currentClient(), accountId());
    // Fetch the profile binary alongside the home catalogue, only after
    // account verification. Instantiate it only if the route still needs it.
    if (location.hash === "#athlete") preload(profileWasm);
    // A direct Adventure link will enter the world after the catalogue.
    if (location.hash === "#aventure" || location.hash === "#aventure/") preload(wasmUrl);
    const graphics = renderPreferences(window);
    const { world, profile } = loaders(
      () => loadViewer(jsUrl, wasmUrl, false, false, graphics),
      () => loadViewer("./athlete-profile.js", profileWasm, true),
      () => location.reload(),
    );
    if (mobile) {
      const { installMobile } = await import("./mobile.js");
      installMobile();
    }
    await mountHome(mobile, world, profile, graphics);
  } catch (error) {
    document.body.classList.remove("home-mode");
    document.getElementById("home").hidden = true;
    document.getElementById("fatal").hidden = false;
    document.querySelector("#fatal p").textContent =
      "Chargement impossible. Recharge la page pour réessayer.";
    throw error;
  }
}

// Both entry points own account listeners and profile state. Start just
// one per document. When leaving a lightweight session for the 3D world,
// the destination is already in the URL. A fresh document releases the
// smaller instance and restores the saved profile without duplicate hooks.
export function loaders(startWorld, startProfile, restart) {
  let world, profile;
  return {
    profile: () => (world ?? (profile ??= startProfile())),
    world() {
      if (profile) {
        restart();
        return Promise.resolve(false);
      }
      return (world ??= startWorld());
    },
  };
}

const profileWasm = "./athlete-profile_bg.wasm";

function preload(href) {
  const link = document.createElement("link");
  link.rel = "preload";
  link.as = "fetch";
  link.crossOrigin = "anonymous";
  link.href = assetUrl(href);
  document.head.append(link);
}

// A preference belongs to this browser. Once the world has started, its
// device is fixed for the page lifetime, except for the automatic fallback.
export function renderPreferences(win) {
  const key = "pyren3d.renderMode";
  let choice = "auto", started = false, forceMap = false, check;
  const gpu = win.navigator?.gpu;
  let capable = !!gpu?.requestAdapter;
  try {
    const stored = win.localStorage.getItem(key);
    if (stored === "2d" || stored === "3d") choice = stored;
  } catch { /* A temporary choice still works before the world starts. */ }
  const mapLink = () => new URLSearchParams(win.location.search).get("rendu") === "2d";
  return {
    get value() { return mapLink() ? "2d" : choice; },
    get active() {
      if (win.document.documentElement.dataset.renderMode === "2d") return "2d";
      if (started) return forceMap ? "2d" : "3d";
    },
    get canUse3D() { return this.active ? this.active === "3d" : capable && this.value !== "2d"; },
    get canSwitch() {
      return this.value === "2d" ? this.active === "3d" : capable && this.active === "2d";
    },
    async checkAdapter() {
      if (started || !this.canUse3D) return;
      // Test availability only. The renderer owns requestDevice and device loss.
      check ??= Promise.resolve().then(() => gpu.requestAdapter()).then(Boolean, () => false);
      capable = await check;
    },
    choose(value) {
      if (!["auto", "2d", "3d"].includes(value)) return false;
      choice = value;
      if (mapLink() && value !== "2d") {
        const url = new URL(win.location.href);
        url.searchParams.delete("rendu");
        win.history.replaceState(win.history.state, "", url);
      }
      try {
        win.localStorage.setItem(key, value);
        return true;
      } catch {
        return false;
      }
    },
    begin(retry) {
      started = true;
      forceMap = retry || this.value === "2d" || (this.value === "auto" && !capable);
      return forceMap;
    },
  };
}

// Device loss normally leaves the game running. An aborted Wasm instance
// cannot be resumed, so only an explicit user action can restart the page.
export function installRenderRecovery(win, graphics = renderPreferences(win)) {
  const { document, location } = win;
  const by = id => document.getElementById(id);
  const key = "pyren3d-retry-map";
  let retry = false;
  try {
    retry = win.sessionStorage.getItem(key) === "1";
    if (retry) win.sessionStorage.removeItem(key);
  } catch { /* Storage can be disabled. WebGPU detection still works. */ }
  const requestedMap = retry || graphics.value === "2d";
  if (graphics.begin(retry)) by("viewport").dataset.forceMap = "";
  const updateRoute = () => {
    // Include legacy links to a 3D camera or a summit. The planner, the
    // adventure and reports provide their own map or waiting screen.
    by("map-alternative").hidden = /^#(?:course|aventure|parapente|bilan|competition)(?:\/|$)/.test(location.hash);
  };
  win.addEventListener("pyren3d-render-mode", () => {
    updateRoute();
    win.addEventListener("hashchange", updateRoute);
    const notice = by("render-notice");
    if (requestedMap) notice.textContent = "Carte 2D activée";
    notice.hidden = false;
    win.setTimeout(() => { notice.hidden = true; }, 7000);
  }, { once: true });
  win.addEventListener("pyren3d-render-aborted", () => {
    const message = document.querySelector("#fatal p");
    message.textContent = "Le moteur 3D s’est arrêté. Redémarrer en 2D interrompt la partie. L’Aventure reprend à la dernière sauvegarde. Si ta sortie solo a été sauvegardée, tu pourras la reprendre depuis l’accueil.";
    const restart = by("retry-map");
    restart.hidden = false;
    restart.onclick = () => {
      try {
        win.sessionStorage.setItem(key, "1");
      } catch {
        // Never change the exact URL of a locally verified offline game.
        if (location.search.startsWith("?aventure=")) {
          message.textContent = "Stockage bloqué. Autorise le stockage de ce site pour reprendre ta partie.";
          return;
        }
        const url = new URL(location.href);
        url.searchParams.set("rendu", "2d");
        location.replace(url);
        return;
      }
      location.reload();
    };
    by("fatal").hidden = false;
    restart.focus?.();
  }, { once: true });
}

// Compile while the HUD and other modules are still loading. Bindings must
// wait for their side effects before instantiating the world. Leave MIME
// fallback and older browsers to wasm-bindgen.
export function compileWorld(response) {
  if (response.ok && response.headers.get("Content-Type") === "application/wasm"
      && typeof WebAssembly.compileStreaming === "function") {
    return WebAssembly.compileStreaming(response);
  }
  return response;
}

async function loadViewer(jsUrl, wasmUrl, profileOnly, adventureOnly = false, graphics) {
  try {
    // Only the world consumes these resources. Match the URLs and fetch
    // credentials used by app.rs so the browser can reuse in-flight loads.
    if (!profileOnly) {
      installRenderRecovery(window, graphics);
      bindBatterySaver(document);
      watchWorld();
      window.pyren3dStartFrames = startFrames;
      if (new URLSearchParams(location.search).get("mesures") === "rendu") {
        try {
          const { measureFrames } = await import("./render-measures.js");
          window.pyren3dStartFrames = frame => startFrames(measureFrames(frame));
        } catch (error) {
          console.warn("Mesures du rendu indisponibles", error);
        }
      }
      preload("tiles/index.json?v=4275");
      preload("terrain-v2.bin?v=4275");
    }
    window.pyren3dAssetUrl = assetUrl;
    const [bindings, moduleOrResponse] = await Promise.all([
      import(jsUrl),
      profileOnly ? fetch(wasmUrl) : fetch(wasmUrl).then(compileWorld),
      ...(adventureOnly ? [import("./hud.js"), import("./faune.js")] : [
        import("./auth.js"), import("./feedback.js"), import("./profil.js"),
      ]),
      ...(profileOnly || adventureOnly
        ? []
        : [
            import("./multiplayer.js"),
            import("./sac.js"),
            import("./ux.js"),
            import("./course.js"),
            import("./hud.js"),
            import("./bilan.js"),
            import("./faune.js"),
          ]),
    ]);
    if (profileOnly) document.body.setAttribute("data-athlete-only", "");
    const wasm = await bindings.default({ module_or_path: moduleOrResponse });
    window.wasmBindings = bindings;
    if (!profileOnly && new URLSearchParams(location.search).get("mesures") === "aventure") {
      import("./adventure-measures.js")
        .then(({ installMeasures }) => installMeasures(bindings.adventureFrames, wasm.memory))
        .catch(error => console.warn("Mesures Aventure indisponibles", error));
    }
    if (!profileOnly) dispatchEvent(new CustomEvent("TrunkApplicationStarted", { detail: { wasm } }));
  } catch (error) {
    const fatal = document.getElementById("fatal");
    fatal.querySelector("p").textContent = "Chargement impossible. Rechargez la page pour réessayer.";
    fatal.hidden = false;
    throw error;
  }
}
