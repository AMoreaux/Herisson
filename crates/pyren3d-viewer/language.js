// Display preference only. The profile's health data, race snapshots and
// adventure saves always keep the original identifiers and text.
const key = "pyren3d.language";
const languages = { fr: "Français", en: "English", es: "Español" };
let current = "fr";
let requested = "fr";
let catalogue;
const pages = new Map();

export function gameText(source) {
  return catalogue ? catalogue.translated(source, current) : source;
}

export function matchesSource(node, value, attr) {
  return catalogue?.matchesSource(node, value, attr);
}

function render(doc, language) {
  if (!pages.get(doc)) pages.set(doc, catalogue.localizePage(doc, catalogue.translated));
  pages.get(doc)(language);
}

export function followLanguage(win) {
  const doc = win.document;
  pages.set(doc, null);
  win.addEventListener("pagehide", () => pages.delete(doc), { once: true });
  doc.documentElement.lang = current;
  if (current !== "fr") render(doc, current);
}

export function savedLanguage(storage) {
  try {
    const value = (storage ?? localStorage).getItem(key);
    if (Object.hasOwn(languages, value)) return value;
  } catch { /* The preference still works in memory. */ }
  return "fr";
}

async function applyLanguage(language) {
  requested = language;
  if (language === current) return;
  // French is the source language. No catalogues or live translation work
  // are needed on the default path.
  if (!catalogue) {
    const loaded = await import("./locales/page.js");
    if (requested !== language) return;
    catalogue = loaded;
    pages.set(document, null);
  }
  for (const doc of pages.keys()) render(doc, language);
  current = language;
}

export function mountLanguageChoice(container) {
  const box = document.createElement("div");
  box.className = "runner-language";
  box.innerHTML = `<label for="runner-language">Langue du jeu</label>
    <select id="runner-language" translate="no">${Object.entries(languages).map(([code, name]) =>
      `<option value="${code}" lang="${code}">${name}</option>`).join("")}</select>
    <small role="status"></small>`;
  const select = box.querySelector("select");
  const status = box.querySelector("small");
  select.value = requested;
  select.onchange = async () => {
    const language = select.value;
    status.textContent = "";
    try {
      await applyLanguage(language);
    } catch {
      if (requested !== language) return;
      select.value = requested = current;
      status.textContent = "Langue indisponible. Réessaie dans un instant.";
      return;
    }
    if (requested !== language) return;
    try {
      localStorage.setItem(key, language);
    } catch {
      status.textContent = "Ce choix ne sera pas mémorisé sur cet appareil.";
    }
  };
  container.append(box);
}

export async function startLanguage() {
  // The in-game dialog is replaced in one operation by the WASM editor.
  // The full athlete page mounts its own selector next to the identity.
  const host = document.getElementById?.("profil-dialog");
  if (host) {
    new MutationObserver(() => {
      const header = host.querySelector(".pf-head > div");
      if (header && !header.querySelector(".runner-language")) mountLanguageChoice(header);
    }).observe(host, { childList: true });
  }
  try {
    await applyLanguage(savedLanguage());
  } catch {
    // A missing language module must not block login or offline play.
    requested = current;
  }
}
