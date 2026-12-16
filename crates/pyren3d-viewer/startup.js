// Device signals stay stable across window resizing and landscape rotation.
export function isMobileDevice({ userAgent, userAgentData, maxTouchPoints }, touchOnly) {
  if (userAgentData?.mobile || userAgentData?.platform === "Android") return true;
  if (/Android|iPhone|iPad|iPod|Mobile|Tablet|Silk\//i.test(userAgent)) return true;
  // iPadOS can request desktop pages and identify itself as a Mac.
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return true;
  return touchOnly && maxTouchPoints > 0 && !/Windows|CrOS/i.test(userAgent);
}

function showMobileScreen() {
  document.body.replaceChildren(document.getElementById("mobile-screen").content);
  // Never copy login fragments, query parameters or local debug flags.
  const link = document.getElementById("site-link");
  link.value = location.origin + location.pathname;
  const status = document.getElementById("copy-status");
  document.getElementById("copy-link").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(link.value);
      link.hidden = true;
      status.textContent = "Lien copié";
    } catch {
      status.textContent = "Sélectionnez le lien pour le copier.";
      link.hidden = false;
      link.focus();
      link.select();
    }
  });
}

export async function start(jsUrl, wasmUrl) {
  const mobile = isMobileDevice(navigator, matchMedia("(pointer: coarse) and (hover: none)").matches);
  if (mobile) showMobileScreen();
  document.body.hidden = false;
  if (mobile) return;

  try {
    const [bindings, response] = await Promise.all([
      import(jsUrl),
      fetch(wasmUrl),
      import("./auth.js"),
      import("./feedback.js"),
      import("./multiplayer.js"),
      import("./profil.js"),
      import("./sac.js"),
      import("./ux.js"),
      import("./course.js"),
      import("./hud.js"),
      import("./bilan.js"),
      import("./faune.js"),
    ]);
    const wasm = await bindings.default({ module_or_path: response });
    window.wasmBindings = bindings;
    dispatchEvent(new CustomEvent("TrunkApplicationStarted", { detail: { wasm } }));
  } catch (error) {
    const fatal = document.getElementById("fatal");
    fatal.querySelector("p").textContent = "Chargement impossible. Rechargez la page pour réessayer.";
    fatal.hidden = false;
    throw error;
  }
}
