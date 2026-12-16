import { bibRoute, openBib, offerMobilePairing } from "./race-phone.js";
import { competition } from "./competition.js";
import { requireAccount } from "./access.js";
export { accountReturn } from "./access.js";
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
  const mobile = isMobileDevice(navigator, matchMedia("(pointer: coarse) and (hover: none)").matches);
  const installed = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  if (location.hash === "#courses" && installed) {
    const last = document.cookie.match(/(?:^|; )anetoLast=([a-f0-9]{32})(?:;|$)/);
    if (last) return openBib({ id: last[1] }, competition);
  }
  const bib = bibRoute(location.hash);
  if (bib) return openBib(bib, competition);
  let viewer;
  if (!(await requireAccount())) {
    if (installed && mobile) offerMobilePairing(document.getElementById("home"));
    return;
  }
  try {
    const load = () => (viewer ??= loadViewer(jsUrl, wasmUrl, mobile));

    await mountHome(mobile, load);
  } catch (error) {
    document.body.classList.remove("home-mode");
    document.getElementById("home").hidden = true;
    document.getElementById("fatal").hidden = false;
    document.querySelector("#fatal p").textContent =
      "Chargement impossible. Recharge la page pour réessayer.";
    throw error;
  }
}

async function loadViewer(jsUrl, wasmUrl, mobile) {
  try {
    const [bindings, response] = await Promise.all([
      import(jsUrl),
      fetch(wasmUrl),
      import("./auth.js"),
      import("./feedback.js"),
      import("./profil.js"),
      ...(mobile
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
    if (mobile) document.body.setAttribute("data-athlete-only", "");
    const wasm = await bindings.default({ module_or_path: response });
    window.wasmBindings = bindings;
    if (!mobile) dispatchEvent(new CustomEvent("TrunkApplicationStarted", { detail: { wasm } }));
  } catch (error) {
    const fatal = document.getElementById("fatal");
    fatal.querySelector("p").textContent = "Chargement impossible. Rechargez la page pour réessayer.";
    fatal.hidden = false;
    throw error;
  }
}
