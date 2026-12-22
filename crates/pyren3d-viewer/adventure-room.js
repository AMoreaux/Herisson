import { mountRest } from "./refuge-rest.js";
import { adventureClock } from "./adventure-hud.js";
import { clock, drop } from "./adventure-ui.js";

// Both layouts share the same buttons and keyboard order.
const stations = [
  ["advice", "Gardien", 30, 28],
  ["shop", "Boutique", 24, 57],
  ["pack", "Équipement", 68, 71],
  ["map", "Carte", 81, 41],
  ["board", "Expéditions", 71, 22],
  ["kitchen", "Cuisine", 18, 38],
  ["dorm", "Dormir", 7, 26],
  ["bench", "Sieste", 38, 63],
  ["exit", "Sortir", 93, 49],
];

export function refugeRoom(action, party) {
  const rest = mountRest(() => document.getElementById("rh-pause").click());
  const room = document.createElement("dialog");
  room.id = "av-room";
  room.setAttribute("aria-labelledby", "hut-name");
  room.innerHTML = `
    <header>
      <div><small><span role="status">Refuge gardé</span><time></time></small><h2 id="hut-name"></h2></div>
      <strong>${drop}<span></span></strong>
      <button data-av="incident" hidden>Imprévu</button>
      <button data-av="resume" hidden>Reprendre</button>
      <button data-av="book">Carnet</button>
    </header>
    <section class="hut-gift" hidden>
      <div><b>Kit de départ équipé</b><small>Tenue, ceinture, flasque et encas</small></div>
      <button data-av="pack">Voir mon kit</button>
      <button data-av="first-loop">Première boucle ›</button>
    </section>
    <div class="hut-pan">
      <div class="hut-stage" id="hut-interior">
      <canvas width="1280" height="720" aria-hidden="true"></canvas>
      <nav aria-label="Dans le refuge">${stations.map(([key,label,x,y]) =>
        `<button style="--x:${x}%;--y:${y}%" data-av="${key}">${label}</button>`).join("")}</nav>
      </div>
    </div>
    <div class="hut-controls">
      <button data-pan="-1" aria-label="Voir à gauche">‹</button>
      <button data-list aria-controls="hut-interior" aria-pressed="false">Services</button>
      <button data-pan="1" aria-label="Voir à droite">›</button>
    </div>
    <footer>
      <div class="hut-state"><span></span><small></small></div>
      <div class="hut-visitors"></div>
      <button data-av="people">Rencontres</button>
    </footer>`;
  document.body.append(room);
  const el = selector => room.querySelector(selector);
  const pan = el(".hut-pan");
  const list = el("[data-list]");
  const arrows = room.querySelectorAll("[data-pan]");
  function edges() {
    const overflow = pan.scrollWidth - pan.clientWidth;
    for (const arrow of arrows) {
      arrow.hidden = overflow < 2;
      arrow.disabled = arrow.dataset.pan < 0 ? pan.scrollLeft <= 1 : pan.scrollLeft >= overflow - 1;
    }
  }
  pan.addEventListener("scroll", edges, { passive: true });
  const resize = new ResizeObserver(edges);
  resize.observe(pan);
  resize.observe(el(".hut-stage"));
  for (const arrow of arrows) arrow.onclick = () => pan.scrollBy({
    left: Number(arrow.dataset.pan) * pan.clientWidth * .76,
    behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
  });
  let offset = 0;
  function layout(grid) {
    if (grid) offset = pan.scrollLeft;
    room.toggleAttribute("data-list", grid);
    list.setAttribute("aria-pressed", String(grid));
    list.textContent = grid ? "Intérieur" : "Services";
    pan.scrollLeft = grid ? 0 : offset;
    pan.scrollTop = 0;
    edges();
  }
  list.onclick = () => layout(!room.hasAttribute("data-list"));
  const visitors = el(".hut-visitors");
  const exit = el('[data-av="exit"]');
  const label = el(".hut-state span");
  let modules, lastRoom, lastGuests, cleanup, lastWeather;
  function show(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }
  room.addEventListener("click", event => {
    const trigger = event.target.closest("[data-av]");
    if (trigger && !trigger.disabled) {
      const service = trigger.dataset.av === "first-loop" ? "board" : trigger.dataset.av;
      for (const station of room.querySelectorAll("nav [data-new]"))
        if (station.dataset.av === service) station.removeAttribute("data-new");
    }
    action(event);
  });
  room.addEventListener("keydown", event => event.stopPropagation());
  room.addEventListener("cancel", event => {
    event.preventDefault();
    if (!exit.disabled) exit.click();
  });

  function paint(s) {
    const j = s.journal;
    const weather = [j.room, j.light < 0.3 ? "night" : j.light < 0.65 ? "dusk" : "day", s.weather?.label || ""];
    if (lastWeather !== weather.join()) {
      lastWeather = weather.join();
      cleanup?.();
      cleanup = modules.scene.drawRoom(el("canvas"), ...weather);
    }
    const guests = modules.presence.roomGuests(j.room);
    const signature = JSON.stringify(guests);
    if (signature === lastGuests) return;
    lastGuests = signature;
    visitors.replaceChildren();
    for (const guest of guests) {
      const button = document.createElement("button");
      button.title = "Inviter " + guest.name + " dans le groupe";
      if (guest.title) button.title += " · " + guest.title;
      button.setAttribute("aria-label", button.title);
      const canvas = document.createElement("canvas");
      modules.scene.portrait(canvas, guest.look);
      button.append(canvas, guest.name);
      if (guest.title) {
        const title = document.createElement("small");
        title.textContent = " · " + guest.title;
        button.append(title);
      }
      button.onclick = async () => (await import("./adventure-party.js")).invite(guest.id);
      visitors.append(button);
    }
  }

  return (s, starter = false) => {
    const j = s?.adventure && s.journal;
    if (!j?.room) {
      rest(null);
      if (room.open) {
        room.close();
        document.getElementById("av-compass").append(party);
        cleanup?.();
        cleanup = lastRoom = lastWeather = lastGuests = null;
        visitors.replaceChildren();
      }
      return;
    }
    if (lastRoom !== j.room) {
      lastRoom = j.room;
      show(el("h2"), j.at);
      room.toggleAttribute("data-starter", starter);
      el(".hut-gift").hidden = !starter;
      room.append(party);
      if (!room.open) room.showModal();
      for (const station of room.querySelectorAll("nav button"))
        station.toggleAttribute("data-new", starter && ["advice", "board", "pack"].includes(station.dataset.av));
      room.removeAttribute("data-list");
      offset = pan.scrollWidth * .30 - pan.clientWidth / 2;
      layout(room.classList.contains("hut-offline"));
      // Keep every service usable even if an offline device lacks the scenery.
      if (!modules) Promise.all([import("./refuge-scene.js"), import("./adventure-presence.js")])
        .then(([scene, presence]) => {
          modules = { scene, presence };
          if (lastRoom === j.room) paint(s);
        }).catch(() => { room.classList.add("hut-offline"); layout(true); });
    }
    show(el("header small span"), starter ? "Premier refuge" : j.title || "Refuge gardé");
    rest(s);
    show(el("strong span"), j.guide ? "∞" : String(j.drops));
    show(el("time"), Number.isFinite(s.scene) ? " · " + adventureClock(s.scene, s.daylightS).hour + (s.season ? " · " + s.season : "") : "");
    el('[data-av="incident"]').hidden = !j.incident;
    const timer = j.rest ? (j.rest.kind === "nap" ? "Sieste" : j.rest.kind === "sleep" ? "Sommeil" : "Récupération")
      + " · " + clock(Math.ceil(j.rest.remaining)) : "";
    el('[data-av="resume"]').hidden = !s.paused;
    const members = Number(party.dataset.members);
    const group = j.size > 1 ? "Cordée de " + j.size : members > 1 ? "Groupe de " + members : "Solo";
    show(label, s.idlePaused ? "Pause automatique" : s.paused ? "En pause" : timer || (j.busy ? "Équipement · " + clock(Math.ceil(j.busy / 3.25))
      : j.cold?.alert ? j.cold.label + " · Réchauffement" : "À l’abri · " + group));
    show(el(".hut-state small"), s.weather ? "Dehors · " + Math.round(s.weather.temp) + " °C · " + s.weather.label : "");
    for (const button of room.querySelectorAll("nav button")) {
      const locked = !!j.rest || !!j.incident || (button === exit && !!j.busy);
      if (button.disabled !== locked) button.disabled = locked;
    }
    if (modules) paint(s);
  };
}
