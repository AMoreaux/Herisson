import { departureOutfit } from "./adventure-inventory.js";
import { adventureIcon } from "./adventure-icons.js";
import { maiaReply } from "./adventure-maia.js";
import { mountRest } from "./refuge-rest.js";
import { massifHour } from "./adventure-hud.js";
import { ADVENTURE_SPEED, canWake, clock, drop, num } from "./adventure-ui.js";
import { walk } from "./refuge-walk.js";
import { stations } from "./refuge-layout.js";

// Line icons stay readable over both bright windows and shaded walls.
const icons = {
  advice: "M5 21v-2a7 5 0 0 1 14 0v2 M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  kitchen: "M3 12h18a9 8 0 0 1-18 0 M7 21h10 M8 8q-2-2 0-5 M12 8q-2-2 0-5 M16 8q-2-2 0-5",
  shop: "M4 8h16l1 13H3L4 8 M8 10V7a4 4 0 0 1 8 0v3",
  pack: "M5 21V10a7 6 0 0 1 14 0v11H5 M10 4V2h4v2 M8 21v-7h8v7 M10 10h4",
  map: "M2 5l7-3 6 3 7-3v17l-7 3-6-3-7 3V5 M9 2v17 M15 5v17",
  board: "M2 20 9 7l4 7 3-5 6 11H2 M9 7V2h6l-2 2 2 2H9",
  dorm: "M3 20V5 M3 17h18v3 M3 13h18v4 M7 10h1 M12 13V8h7l2 5",
  bench: "M13 2q2 6-4 9l-2-4Q-1 20 12 22q10-1 7-13l-2 3q1-6-4-10 M9 21q-1-3 3-7 4 4 3 7",
  exit: "M11 3H4v18h7 M10 12h12l-5-5 M22 12l-5 5",
  turn: "M8 5 3 10l5 5 M3 10h12a5 5 0 1 1 0 10h-2",
  list: "M4 5h1 M4 12h1 M4 19h1 M10 5h10 M10 12h10 M10 19h10",
  eye: "M2 12Q12 -3 22 12Q12 27 2 12Z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
};
const icon = key => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[key]}"/></svg>`;

export function refugeRoom(action, party, readLook, readItems, command, readPlan) {
  const rest = mountRest(() => document.getElementById("rh-pause").click(), () => walker?.life.stop(), action);
  const room = document.createElement("dialog");
  room.id = "av-room";
  room.setAttribute("aria-labelledby", "hut-name");
  room.innerHTML = `
    <header>
      <div><small><span role="status">Refuge gardé</span><time></time></small><h2 id="hut-name"></h2></div>
      <strong>${drop}<span></span></strong>
      <button data-av="incident" hidden>Imprévu</button>
      <button data-av="resume" hidden>Reprendre</button>
      <button data-av="character" aria-label="Personnage" title="Personnage">${adventureIcon("user")}<span>Personnage</span></button>
      <button data-av="book">Carnet</button>
    </header>
    <section class="hut-gift" hidden>
      <div><b>Kit de départ équipé</b><small>Tenue, ceinture, flasque et encas</small></div>
      <button data-av="pack">Voir mon kit</button>
      <button data-av="first-loop">Première boucle ›</button>
    </section>
    <div class="hut-pan">
      <div class="hut-stage" id="hut-interior">
        <canvas tabindex="0" aria-label="Marcher dans le refuge" aria-describedby="hut-help"></canvas>
        <span class="hut-point" hidden></span>
        <nav aria-label="Dans le refuge">${stations.map(([key,label]) =>
          `<button data-av="${key}" aria-label="${label}">${icon(key)}<span>${label}</span></button>`).join("")}</nav>
        <div class="hut-stick" aria-hidden="true"><i></i></div>
        <span class="hut-loading" role="status">Entrée au refuge…</span>
      </div>
      <button data-dining hidden>${icon("kitchen")}<span></span></button>
      <button data-seat aria-label="À table avec Maïa">À table<span> · Maïa</span></button>
      <div class="hut-life">
        <span role="status"></span>
        <div data-topics hidden>
          <div data-maia-actions></div>
          <div class="hut-topics" role="group" aria-label="Parler à Maïa">
            <button data-topic="local">Ici</button>
            <button data-topic="self">Ma forme</button>
            <button data-topic="pack">Mon sac</button>
            <button data-topic="path">Le chemin</button>
            <button data-topic="mission">Défi local</button>
          </div>
          <button data-cup hidden>Boire</button>
        </div>
        <button data-skip>Passer</button>
      </div>
      <div class="hut-controls">
        <button data-turn>${icon("turn")}<span>Coin nuit</span></button>
        <button data-stop hidden>Arrêter</button>
        <button data-signs aria-label="Repères" aria-pressed="true" title="Masquer les repères">${icon("eye")}</button>
        <button data-list aria-controls="hut-interior" aria-pressed="false">${icon("list")}<span>Services</span></button>
      </div>
      <div id="hut-help">
        <span>Flèches ou ZQSD pour marcher · Glisser pour regarder · Cliquer sur un objet ou utiliser E à proximité</span>
        <span>Toucher le sol ou un objet · Glisser pour regarder</span>
      </div>
    </div>
    <footer>
      <div class="hut-state"><span></span><small></small></div>
      <div class="hut-visitors"></div>
      <button data-av="wake" hidden>Se réveiller</button>
      <button data-av="people">Rencontres</button>
    </footer>`;
  room.append(party);
  document.body.append(room);
  const el = selector => room.querySelector(selector);
  const list = el("[data-list]");
  const canvas = el(".hut-stage canvas");
  const signs = el("[data-signs]");
  const nav = el("nav");
  const seat = el("[data-seat]");
  const topics = el("[data-topics]");
  const cup = el("[data-cup]");
  const caption = el(".hut-life span");
  const links = el("[data-maia-actions]");
  const skip = el("[data-skip]");
  signs.onclick = () => {
    const hidden = room.toggleAttribute("data-quiet");
    signs.setAttribute("aria-pressed", String(!hidden));
    signs.title = hidden ? "Afficher les repères" : "Masquer les repères";
  };
  let session, walker, latest, leaving, hour, sipMl;
  // The conversation also works from Services, without a renderer or a 3D portrait.
  function talk(topic) {
    let state;
    try { state = command?.("info", { view: "advice" }); }
    catch { /* The other room services remain available. */ }
    const reply = maiaReply(topic, latest, state, command, readPlan?.());
    caption.textContent = "Maïa · " + reply.text;
    links.innerHTML = reply.actions.join("");
    for (const button of topics.querySelectorAll("[data-topic]"))
      button.setAttribute("aria-pressed", String(button.dataset.topic === topic));
    sipMl = state?.pack?.sipMl;
    cup.hidden = !sipMl;
    if (sipMl) cup.textContent = "Boire · " + num(sipMl) + " ml";
  }
  function stand(focus = true) {
    if (room.dataset.shot !== "table") return false;
    walker?.life.stop();
    delete room.dataset.shot;
    topics.hidden = true;
    if (focus) (seat.offsetWidth ? seat : canvas).focus({ preventScroll: true });
    return true;
  }
  seat.onclick = () => {
    if (seat.disabled || room.dataset.shot) return;
    walker?.reset();
    walker?.life.play("table");
    room.dataset.shot = "table";
    topics.hidden = false;
    skip.textContent = "Se lever";
    talk("local");
    el("[data-topic=local]").focus({ preventScroll: true });
    el(".hut-life").scrollTop = 0;
  };
  topics.addEventListener("click", event => {
    const topic = event.target.closest("[data-topic]")?.dataset.topic;
    if (topic) talk(topic);
  });
  cup.onclick = () => {
    if (!command || !sipMl || cup.disabled || room.dataset.shot !== "table") return;
    try {
      command("cup");
      caption.textContent = "Eau du refuge · " + num(sipMl) + " ml bus. Tes flasques restent intactes.";
      walker?.life.sip();
    } catch (error) {
      caption.textContent = error.message;
    }
  };
  skip.onclick = () => stand();
  function layout(grid) {
    stand(false);
    walker?.life.stop();
    walker?.reset();
    room.toggleAttribute("data-list", grid);
    list.setAttribute("aria-pressed", String(grid));
    list.querySelector("span").textContent = grid ? "Intérieur" : "Services";
    el(".hut-stage").scrollTop = 0;
    if (room.open && room.contains(document.activeElement)) {
      const target = grid ? nav.querySelector("button:enabled") || list : canvas;
      target.focus({ preventScroll: true });
    }
  }
  list.onclick = () => layout(!room.hasAttribute("data-list"));
  function fallback() {
    session?.abort();
    walker = null;
    room.classList.remove("hut-loading");
    room.classList.add("hut-offline");
    layout(true);
  }
  canvas.addEventListener("webglcontextlost", e => {
    e.preventDefault();
    if (room.open) fallback();
  });

  async function enter(s) {
    session?.abort();
    session = new AbortController();
    const { signal } = session;
    walker = null;
    room.classList.remove("hut-offline");
    room.classList.add("hut-loading");
    layout(false);
    try {
      const [scene, presence] = await Promise.all([import("./refuge-scene.js"), import("./adventure-presence.js")]);
      if (signal.aborted) return;
      modules = { scene, presence };
      paint(latest);
      const interior = await scene.interior(canvas, s.journal, signal);
      if (signal.aborted) return;
      interior.guests(presence.roomGuests(latest.journal.room));
      walker = walk(room, interior, signal, readLook);
      room.classList.remove("hut-loading");
      walker.update(latest,hour);
      const j = latest.journal;
      if (!j.incident && !j.rest && !latest.paused && !room.dataset.shot) walker.life.play("arrival");
    } catch (error) {
      if (!signal.aborted) {
        console.warn("Intérieur 3D indisponible", error);
        fallback();
      }
    }
  }

  const visitors = el(".hut-visitors");
  const exit = el('[data-av="exit"]');
  const label = el(".hut-state span");
  let modules, lastRoom, lastGuests, outfitRevision, outfitBusy;
  function refreshOutfit() {
    if (!room.open || !readItems) return;
    const { missing, ready } = departureOutfit(readItems());
    const first = room.hasAttribute("data-starter");
    const banner = el(".hut-gift");
    banner.hidden = !first && !missing.length;
    banner.toggleAttribute("data-missing", !!missing.length);
    show(el(".hut-gift b"), missing.length ? "Tenue incomplète" : ready ? "Kit de départ équipé" : "Tenue équipée");
    show(el(".hut-gift small"), missing.length ? "À enfiler · " + missing.join(", ")
      : ready ? "Tenue, sac, flasque et encas" : "Vérifie ton sac et tes provisions");
    show(el('.hut-gift [data-av="pack"]'), missing.length ? "Voir ma tenue" : "Voir mon kit");
    el('[data-av="first-loop"]').hidden = !first;
  }
  function show(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }
  function leave() {
    leaving = true;
    try { exit.click(); } finally { leaving = false; }
  }
  room.addEventListener("click", event => {
    const trigger = event.target.closest("[data-av]");
    if (trigger && !trigger.disabled) {
      stand(false);
      if (!leaving && walker?.approach(trigger)) return;
      walker?.reset();
      walker?.life.stop();
      if (!leaving && trigger === exit && !latest.paused && walker?.life.play("departure", "", leave)) return;
      const service = trigger.dataset.av === "first-loop" ? "board" : trigger.dataset.av;
      for (const station of room.querySelectorAll("nav [data-new]"))
        if (station.dataset.av === service) station.removeAttribute("data-new");
    }
    action(event);
  });
  room.addEventListener("keydown", event => {
    event.stopPropagation();
    if (event.key === "Escape" && stand()) event.preventDefault();
  });
  room.addEventListener("cancel", event => {
    event.preventDefault();
    if (stand()) return;
    if (walker?.cancel()) return;
    if (room.hasAttribute("data-list") && !room.classList.contains("hut-offline")) return layout(false);
    leave();
  });

  function paint(s) {
    const j = s.journal;
    const guests = modules.presence.roomGuests(j.room);
    const signature = JSON.stringify(guests);
    if (signature === lastGuests) return;
    lastGuests = signature;
    walker?.guests(guests);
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

  function update(s, starter = false) {
    latest = s;
    const j = s?.adventure && s.journal;
    if (!j?.room) {
      rest(null);
      if (room.open) {
        stand(false);
        room.close();
        window.pyrenHutSound?.(null);
        session?.abort();
        session = walker = lastRoom = lastGuests = null;
        visitors.replaceChildren();
      }
      return;
    }
    const entering = lastRoom !== j.room;
    seat.disabled = !!j.rest || !!j.incident;
    cup.disabled = seat.disabled || !!j.busy || !!s.paused;
    if (entering || seat.disabled) stand(false);
    if (entering) {
      lastRoom = j.room;
      show(el("h2"), j.at);
      room.toggleAttribute("data-starter", starter);
      el(".hut-gift").hidden = !starter;
      if (!room.open) room.showModal();
      for (const station of room.querySelectorAll("nav button"))
        station.toggleAttribute("data-new", starter && ["advice", "board", "pack"].includes(station.dataset.av));
      enter(s);
    }
    if (entering || outfitRevision !== j.rev || (outfitBusy && !j.busy)) {
      outfitRevision = j.rev;
      refreshOutfit();
    }
    outfitBusy = !!j.busy;
    show(el("header small span"), starter ? "Premier refuge" : j.title || "Refuge gardé");
    show(el("strong span"), j.guide ? "∞" : String(j.drops));
    const local = Number.isFinite(s.scene) ? massifHour(s.scene) : "";
    hour = Number.parseInt(local,10);
    show(el("time"), local ? " · " + local + (s.season ? " · " + s.season : "") : "");
    el('[data-av="incident"]').hidden = !j.incident;
    const timer = j.rest ? (j.rest.kind === "nap" ? "Sieste" : j.rest.kind === "sleep" ? "Sommeil" : "Récupération")
      + " · " + clock(Math.ceil(j.rest.remaining)) : "";
    el('[data-av="wake"]').hidden = !canWake(j.rest);
    el('[data-av="resume"]').hidden = !s.paused;
    const members = Number(party.dataset.members);
    const group = j.size > 1 ? "Cordée de " + j.size : members > 1 ? "Groupe de " + members : "Solo";
    show(label, timer || (s.idlePaused ? "Pause automatique" : s.paused ? "En pause" : j.busy ? "Équipement · " + clock(Math.ceil(j.busy / ADVENTURE_SPEED))
      : j.cold?.alert ? j.cold.label + " · Réchauffement" : "À l’abri · " + group));
    show(el(".hut-state small"), s.weather ? "Dehors · " + Math.round(s.weather.temp) + " °C · " + s.weather.label : "");
    for (const button of room.querySelectorAll("nav button")) {
      const locked = !!j.rest || !!j.incident || (button === exit && !!j.busy);
      if (button.disabled !== locked) button.disabled = locked;
    }
    walker?.update(s,hour);
    window.pyrenHutSound?.(room,s);
    rest(s, !!room.dataset.shot && room.dataset.shot === j.rest?.kind);
    if (modules) paint(s);
  }
  update.refreshOutfit = refreshOutfit;
  update.play = (kind, label, onEnd) => walker?.life.play(kind, label, onEnd);
  return update;
}
