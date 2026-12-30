import { esc } from "./course-ui.js";

// Keep warnings beside their action. Only a choice that needs confirmation
// opens a dialog, and a distress countdown always takes precedence.
export function impactNote(text) {
  return text ? `<span class="av-impact">${esc(text)}</span>` : "";
}

export function napImpact(status) {
  if (!status?.z2TargetS || !status.z2S) return "";
  const minutes = Math.floor(status.z2S / 60);
  const elapsed = minutes ? minutes + " min" : status.z2S + " s";
  return "Ta série en Z2 (" + elapsed + " sur " + status.z2TargetS / 60 +
    " min) repartira de zéro. Tu gardes ton D+.";
}

let active;

export function cancelChoice() {
  active?.close("cancel");
}

export async function modalChoice(markup, owner) {
  if (active || (owner && !owner.open)) return "";
  const prompt = document.createElement("dialog");
  active = prompt;
  prompt.className = "av-dialog av-kits av-kit-confirm";
  prompt.setAttribute("aria-labelledby", "av-kit-question");
  prompt.innerHTML = markup;
  if (prompt.querySelector("#av-impact-detail")) prompt.setAttribute("aria-describedby", "av-impact-detail");
  prompt.addEventListener("keydown", event => event.stopPropagation());
  const cancel = () => prompt.close("cancel");
  owner?.addEventListener("close", cancel);
  document.body.append(prompt);
  try {
    prompt.showModal();
    await new Promise(resolve => prompt.addEventListener("close", resolve, { once: true }));
    return owner && !owner.open ? "" : prompt.returnValue;
  } finally {
    owner?.removeEventListener("close", cancel);
    prompt.remove();
    active = null;
  }
}

export async function confirmImpact({ title, lines, confirm, hint, owner }) {
  const choice = await modalChoice(`<div class="av-scroll" tabindex="0">
    <h3 id="av-kit-question">${esc(title)}</h3>
    <div id="av-impact-detail">
      <div class="av-kit-transfer">${lines.filter(Boolean).map(line => `<p>${esc(line)}</p>`).join("")}</div>
      ${hint ? `<p>${esc(hint)}</p>` : ""}
    </div>
  </div>
  <form method="dialog" class="av-kit-actions">
    <button value="cancel" autofocus>Annuler</button>
    <button value="confirm" class="av-primary">${esc(confirm)}</button>
  </form>`, owner);
  return choice === "confirm";
}
