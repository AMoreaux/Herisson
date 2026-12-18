import { bibRoute, openBib, scanBib } from "./race-phone.js";
import { requireAccount } from "./access.js";
export { accountReturn } from "./access.js";
import { setupApp, appAction } from "./pwa.js";
import { mountHome } from "./home.js";

// Device signals stay stable across window resizing and landscape rotation.
export function isMobileDevice({ userAgent, userAgentData, maxTouchPoints }, touchOnly) {
  if (userAgentData?.mobile || userAgentData?.platform === "Android") return true;
  if (/Android|iPhone|iPad|iPod|Mobile|Tablet|Silk\//i.test(userAgent)) return true;
  // iPadOS can request desktop pages and identify itself as a Mac.
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return true;
  return touchOnly && maxTouchPoints > 0 && !/Windows|CrOS/i.test(userAgent);
}

export async function start(jsUrl, wasmUrl) {
  try {
    await boot(jsUrl, wasmUrl);
  } finally {
    delete document.documentElement.dataset.launch;
  }
}

async function boot(jsUrl, wasmUrl) {
  const mobile = isMobileDevice(navigator, matchMedia("(pointer: coarse) and (hover: none)").matches);
  const installed = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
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
    // Fetch the profile binary alongside the home catalogue, only after
    // account verification. Instantiate it only if the route still needs it.
    if (location.hash === "#athlete") preload(profileWasm);
    const { world, profile } = loaders(
      () => loadViewer(jsUrl, wasmUrl, false),
      () => loadViewer("./athlete-profile.js", profileWasm, true),
      () => location.reload(),
    );
    if (mobile) {
      const { installMobile } = await import("./mobile.js");
      installMobile();
    }
    await mountHome(mobile, world, profile);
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
  link.href = href;
  document.head.append(link);
}

async function loadViewer(jsUrl, wasmUrl, profileOnly) {
  try {
    // Only the world consumes these resources. Match the URLs and fetch
    // credentials used by app.rs so the browser can reuse in-flight loads.
    if (!profileOnly) {
      preload("tiles/index.json?v=4275");
      preload("terrain-v2.bin?v=4275");
    }
    const [bindings, response] = await Promise.all([
      import(jsUrl),
      fetch(wasmUrl),
      import("./auth.js"),
      import("./feedback.js"),
      import("./profil.js"),
      ...(profileOnly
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
    const wasm = await bindings.default({ module_or_path: response });
    window.wasmBindings = bindings;
    if (!profileOnly) dispatchEvent(new CustomEvent("TrunkApplicationStarted", { detail: { wasm } }));
  } catch (error) {
    const fatal = document.getElementById("fatal");
    fatal.querySelector("p").textContent = "Chargement impossible. Rechargez la page pour réessayer.";
    fatal.hidden = false;
    throw error;
  }
}
