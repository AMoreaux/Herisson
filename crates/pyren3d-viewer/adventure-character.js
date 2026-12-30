import { assetUrl } from "./public-assets.js";
import { esc } from "./course.js";
import { metres, num } from "./adventure-ui.js";
import { adventureIcon as icon, disciplineIcon } from "./adventure-icons.js";
import { nextGoals } from "./adventure-feed.js";
import { handQuantity } from "./adventure-drag.js";
import { fieldCharacter } from "./adventure-inventory.js";
import { trackedSkill } from "./adventure-skills.js";

const tabs = [
  ["character", "user", "Personnage"], ["athlete", "mountain", "Compétences"],
  ["pack", "backpack", "Équipement"], ["feats", "trophy", "Exploits"],
];

export function characterNav() {
  return `<span class="av-brand" aria-hidden="true"><img src="assets/app/mark.png" alt="">Hérisson</span>
    <nav class="av-tabs av-roster" aria-label="Personnage et équipement">
    ${tabs.map(([id, glyph, name]) =>
      `<button type="button" data-av="roster" data-id="${id}">${icon(glyph)}${name}</button>`).join("")}</nav>`;
}

function identity({ avatar, journey: j }) {
  const next = j.level?.next;
  const count = j.guideCount || 0;
  const rank = j.level ? `<span title="Parcours · Niv. ${j.level.number} · ${esc(j.level.title)}">
    ${icon("mountain")}${esc(j.level.title)}</span>` : "";
  return `<div class="av-identity">
    <div><h3>${esc(avatar.name)}</h3>${rank}</div>
    ${next ? `<button data-av="feats" aria-label="Prochain statut · ${esc(next[1])} · ${count} / ${next[0]} succès">
      ${esc(next[1])} · ${count}/${next[0]} succès
      <progress aria-label="Progression vers ${esc(next[1])}" max="${next[0]}" value="${count}"></progress>
    </button>` : j.guide ? '<button data-av="feats">Sponsorisé · Gouttes illimitées</button>' : ""}
  </div>`;
}

function disciplines(rows) {
  if (!rows?.length) return '<button data-av="athlete">Compétences</button>';
  return `<section class="av-levels"><h3>Disciplines</h3>${rows.map(d => {
    const max = d.next == null ? 1 : d.next - d.start;
    const value = d.next == null ? 1 : d.xp - d.start;
    const label = d.next == null ? "Niveau maximum" : num(value) + " / " + num(max) + " XP";
    return `<button data-av="discipline" data-id="${esc(d.name)}" aria-label="${esc(d.name)} Niv. ${d.level} · ${label}">
      ${disciplineIcon(d.name)}<b>${esc(d.name)}</b><span>Niv. ${d.level}</span>
      <progress aria-label="Expérience en ${esc(d.name)}" max="${max}" value="${value}"></progress>
      <strong>${label}</strong>
    </button>`;
  }).join("")}</section>`;
}

function suggestion(s) {
  const { journey: j, pack, status, here } = s;
  const pin = trackedSkill(s);
  if (pin) return [pin.name, pin.discipline + " · " + (pin.achieved ? "Technique acquise" : "Encore " + num(pin.remaining) + " XP"),
    "Voir la technique", "discipline", pin.discipline];
  if (status?.goal) return ["Premier refuge", "Rejoins le refuge pour récupérer ton kit de départ.", "Voir l’objectif", "book"];
  const bag = "salomon-adv-skin-5";
  if (j.achievements?.includes("1 km") && !pack.items?.some(i => i.id === bag && (i.qty || i.reserve)) &&
      (pack.capacityMl || 0) < 5000) {
    return ["Sac de 5 L", "1 km parcouru · Retrait au coffre du refuge", "Voir la récompense", "reward-bag"];
  }
  const goal = nextGoals(j)[0];
  if (goal) {
    const left = goal.axis ? num(goal.remaining) + " m D+" : metres(goal.remaining);
    const detail = "Encore " + left + " pour " + (goal.badge ? "le palier " : "le succès ") + goal.title;
    if (!goal.axis && here?.guarded && here.id === "refuge:way/63820853" && goal.limit <= 3000) {
      const first = goal.limit <= 1000;
      return [first ? "Boucle de l’Hospice" : "Boucle des prairies", detail, "Voir la boucle", "character-loop", first ? "hospice-loop" : "hospice-2"];
    }
    return [goal.axis ? "Dénivelé cumulé" : "Distance cumulée", detail, "Voir mes objectifs", "book"];
  }
  return ["Prochaine expédition", "Retrouve tes défis et ton itinéraire.", "Ouvrir le carnet", "book"];
}

export function characterProgress(s) {
  const [title, detail, action, av, id = ""] = suggestion(s);
  return `${identity(s)}${disciplines(s.journey.disciplines)}
    <button class="av-profile-goal" data-av="${av}" data-id="${esc(id)}">
      <b>${esc(title)}</b><span>${esc(detail)}</span>
      <strong>${action}${icon("arrow-right")}</strong>
    </button>`;
}

// Stored portions and progress ticks do not affect the pose. A second
// portion actually held in hand needs a separate layer on the other side.
export function characterGear(pack) {
  return JSON.stringify((pack.items || [])
    .filter(i => i.qty && ["worn","hand","strap","pocket","flaskright","hose"].includes(i.slot))
    .map(i => [i.slot, i.side, i.kind, i.id, i.capacityMl, i.slot === "hand" && handQuantity(i)]));
}

export function character(s) {
  const { pack } = s;
  return `<div class="av-character" data-inventory>
    <div class="av-portrait">
      <canvas class="av-portrait-art" role="img" aria-label="Tenue de ${esc(s.avatar.name)}" width="512" height="1536"></canvas>
      <img class="av-portrait-fallback" hidden src="${esc(assetUrl("assets/athlete-" + (s.avatar.female ? "cretes" : "sommet") + ".webp"))}"
        alt="Portrait de ${esc(s.avatar.name)}" width="1698" height="926">
      <button type="button" class="av-portrait-switch">
        <span><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round">
          <path d="M12 2 21 7v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10"/>
        </svg>Tenue 3D</span>
        <span>${icon("user")}Tenue 2D</span>
      </button>
      ${fieldCharacter((pack.items || []).filter(i => i.qty), pack.handsFree ?? 2, true)}
      <div class="av-turn">
        <button data-av="turn" data-id="-1" aria-label="Tourner vers la gauche">${icon("chevron-left")}</button>
        <button data-av="turn" data-id="1" aria-label="Tourner vers la droite">${icon("chevron-right")}</button>
      </div>
    </div>
    <div class="av-character-info">
      ${characterProgress(s)}
      <div class="av-profile-links">
        <button data-av="roster" data-id="pack" aria-label="Mon sac · ${num(pack.massG)} g · ${num(pack.waterMl)} ml d’eau">
          ${icon("backpack")}${num(pack.massG)} g · ${num(pack.waterMl)} ml</button>
        <button data-av="people">${icon("users")}Rencontres</button>
        ${pack.zoom ? `<button data-av="sight">Jumelles ×${pack.zoom}</button>` : ""}
        <button data-av="sync">Sauvegarde</button>
      </div>
    </div></div>`;
}
