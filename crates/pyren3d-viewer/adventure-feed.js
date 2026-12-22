import { drop, drops, num } from "./adventure-ui.js";

const kinds = {
  place: ["Lieu découvert", "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"],
  visit: ["Étape", "M5 22V3h14l-3 5 3 5H5"],
  animal: ["Faune", "M4 17q8-14 16 0c2 8-5 3-8 3s-10 5-8-3ZM4 8v2M9 4v2M15 4v2M20 8v2"],
  unlock: ["Débloqué", "M6 10V7a6 6 0 0 1 12 0M4 10h16v11H4zM12 14v3"],
  rank: ["Rang acquis", "M3 19 10 5l4 8 2-4 5 10H3Z"],
  skill: ["Rang actif", "M4 17l8-8 8 8M4 10l8-8 8 8"],
  descent: ["Sommet atteint", "M2 19 9 6l4 7 3-5 6 11ZM5 13h8"],
  homecoming: ["Retour autonome", "M2 11 12 3l10 8M5 9v12h14V9M10 21v-7h4v7"],
  badge: ["Succès", "M6 3h12v5a6 6 0 0 1-12 0ZM6 5H2q0 7 6 7m10-7h4q0 7-6 7M12 14v6m-4 1h8"],
  party: ["Cordée", "M2 19 9 6l4 7 3-5 6 11ZM5 13h8"],
  goal: ["Défi", "M5 22V3h14l-3 5 3 5H5"],
  view: ["Panorama", "M2 19 9 6l4 7 3-5 6 11Z"],
  effort: ["Effort", "M2 12h5l4-9 3 18 3-9h5"],
};

const visible = 3;
const lifetime = 5500;

// Each visible entry gets its own reading time, even on a group arrival.
export function advanceFeed(rows, now, event) {
  for (let i = rows.length - 1; i >= 0; i--)
    if (rows[i].until <= now) rows.splice(i, 1);
  if (event) {
    const active = event.kind === "effort" && rows.find(row => row.kind === "effort");
    if (active) {
      active.amount += event.amount;
      if (active.until !== Infinity) active.until = now + lifetime;
    } else {
      if (rows.length === 9) rows.splice(visible, 1);
      rows.push({ ...event, until: Infinity });
    }
  }
  for (const row of rows.slice(0, visible))
    if (row.until === Infinity) row.until = now + lifetime;
}

export function feedLabel({ name, amount, kind }) {
  const title = kinds[kind][0];
  return (name === title ? title : title + " · " + name) + (amount ? " · +" + drops(amount) : "");
}

function line(row) {
  const el = document.createElement("div");
  const [title, path] = kinds[row.kind];
  el.dataset.kind = row.kind;
  el.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + path +
    '"/></svg><span></span><strong>' + drop + '<span></span></strong>';
  el.querySelector("span").textContent = ["unlock", "badge", "party", "place", "skill"].includes(row.kind) ? title + " · " + row.name : row.name;
  el.querySelector("strong").hidden = !row.amount;
  return el;
}

export function highlight({ kind, name, count, target, promotion, amount }) {
  if (kind === "descent") return ["Sommet atteint", name, "+" + drops(amount) + " en rentrant au refuge sans secours"];
  if (kind === "homecoming") return ["Expédition accomplie", name, "+" + drops(amount) + " de prime de retour"];
  if (kind === "rank") return ["Rang acquis", name, "Actif après un sommeil complet"];
  if (kind === "skill") return ["Nouveau rang actif", name, "Tes aptitudes ont progressé"];
  if (kind !== "badge") return null;
  if (target && count === target)
    return ["Niveau Guide atteint · " + name, "Sponsorisé par le Hérisson", "∞ Gouttes illimitées"];
  if (promotion) return ["Nouveau statut · " + count + " succès", promotion, name];
  const progress = count < target ? count + " / " + target + " succès vers le niveau Guide" : "";
  return ["Succès débloqué", name, progress];
}

function celebrations(controls) {
  const box = document.createElement("div");
  box.id = "av-celebration";
  box.setAttribute("role", "status");
  box.setAttribute("aria-atomic", "true");
  controls.append(box);
  const queue = [];
  let timer;
  function next() {
    timer = null;
    box.replaceChildren();
    if (!queue.length) return;
    const { kind, labels } = queue.shift();
    const card = document.createElement("div");
    card.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${kinds[kind][1]}"/></svg>
      <small></small><strong></strong><span></span>`;
    labels.forEach((text, index) => card.children[index + 1].textContent = text);
    box.append(card);
    timer = setTimeout(next, 4200);
  }
  return {
    box,
    push(kind, labels) {
      queue.push({ kind, labels });
      if (!timer) next();
    },
    clear() {
      clearTimeout(timer);
      timer = null;
      queue.length = 0;
      box.replaceChildren();
    },
  };
}

export function mountFeed(controls) {
  const box = document.createElement("div");
  box.id = "av-feed";
  box.setAttribute("role", "log");
  box.setAttribute("aria-label", "Événements de l’aventure");
  controls.append(box);
  const awards = celebrations(controls);
  const rows = [];
  let timer;
  function paint(event) {
    const labels = event && highlight(event);
    if (labels) return awards.push(event.kind, labels);
    clearTimeout(timer);
    const now = performance.now();
    advanceFeed(rows, now, event);
    for (const el of [...box.children])
      if (!rows.some(row => row.el === el)) el.remove();
    for (const row of rows.slice(0, visible)) {
      const el = (row.el ??= line(row));
      const label = feedLabel(row);
      if (el.getAttribute("aria-label") !== label) {
        el.setAttribute("aria-label", label);
        if (row.amount) el.querySelector("strong span").textContent = "+" + num(row.amount);
      }
      if (!el.parentNode) box.append(el);
    }
    if (rows.length) timer = setTimeout(paint, Math.min(...rows.map(r => r.until)) - now + 1);
  }
  window.addEventListener("adventure-feed", e => {
    const data = JSON.parse(e.detail);
    if (Object.hasOwn(kinds, data.kind)) paint(data);
  });
  return {
    announce: paint,
    move(host, overlay) {
      const front = overlay || host || controls;
      if (awards.box.parentNode !== front) front.append(awards.box);
      const parent = host || controls;
      if (box.parentNode !== parent) parent.append(box);
    },
    clear() {
      clearTimeout(timer);
      awards.clear();
      rows.length = 0;
      box.replaceChildren();
    },
  };
}
