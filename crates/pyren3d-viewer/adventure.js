import { esc } from "./course.js";
import {
  renderBook,
  routePreview,
  drawHistory,
  metres,
  drops,
  names,
  clock,
  storeRows,
  comparison,
  searchPlaces,
  fact,
} from "./adventure-carnet.js";

const command = (op, extra = {}) => {
  const response = JSON.parse(window.pyren3dCourse(JSON.stringify({ action: "adventure", op, ...extra })));
  if (response.error) throw new Error(response.error);
  return response;
};
export { command as adventureCommand };
const heading = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];
const drop =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2C11 4 5 11 5 15a7 7 0 0 0 14 0c0-4-6-11-7-13Z" fill="#6bd3fc"/><path d="M8 15q0 3 3 3" fill="none" stroke="white" stroke-width="1.5" stroke-linecap="round"/></svg>';
const book =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4a2 2 0 0 1 2-2h12v17H7a2 2 0 0 0 0 4h12M5 4v17m3-8 3-5 2 3 1-1 2 3H8Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>';

export function lampStatus(j) {
  if (j.lampPct == null) return "";
  if (!j.lampPct) return "Frontale vide";
  if (j.lampPct <= 20) return "Frontale faible · " + j.lampPct + " %";
  return j.lamp ? "Frontale · " + j.lampPct + " %" : "";
}

export function packStatus(j) {
  if (j.rest?.kind === "recovery") return "";
  const c = j.cold;
  const protection = c?.blanket ? "Couverture " + clock(Math.ceil(c.blanket / 3.25)) : "";
  return [c?.alert && c.label, protection, lampStatus(j)].filter(Boolean).join(" · ");
}

export function nextStep(j, gps) {
  if (j.incident) return "Imprévu · " + j.incident.title;
  if (j.camp && j.rest?.kind === "sleep") return "Sommeil · " + clock(Math.ceil(j.rest.remaining));
  if (j.camp) return j.camp.remaining > 0
    ? "Montage · " + clock(Math.ceil(j.camp.remaining / 3.25))
    : "Bivouac · " + j.camp.name;
  if (j.waiting) return "Cordée en attente";
  if (j.effect) return j.effect.title + " · " + clock(j.effect.remaining / 3.25);
  if (j.rest?.kind === "recovery" && j.rescueCause)
    return j.rescueCause[0].toUpperCase() + j.rescueCause.slice(1) + " · Récupération " + clock(Math.ceil(j.rest.remaining));
  if (j.rest)
    return (
      (j.rest.kind === "nap" ? "Sieste" : j.rest.kind === "sleep" ? "Sommeil" : "Récupération") +
      " · " +
      clock(Math.ceil(j.rest.remaining))
    );
  if (j.busy > 0) return "Équipement · " + clock(j.busy / 3.25);
  if (j.guarded) return "Refuge · Boutique";
  if (j.goal && gps == null)
    return "GPS La Rencluse · " + metres(j.goal.distance) + " " + heading[Math.round(j.goal.bearing / 45) % 8];
  return "";
}

export function adventureDesk() {
  const controls = document.createElement("section");
  controls.id = "av-quick";
  controls.hidden = true;
  controls.setAttribute("aria-label", "Aventure");
  controls.innerHTML =
    `<button data-av="book" type="button">` +
    book +
    "Carnet <span>" +
    drop +
    '<b>0</b></span></button><button type="button" class="av-goal" data-av="suggest" hidden></button>';
  const dialog = document.createElement("dialog");
  dialog.id = "av-dialog";
  dialog.className = "av-dialog";
  dialog.setAttribute("aria-labelledby", "av-heading");
  dialog.innerHTML =
    `<header><button type="button" data-av="back" aria-label="Retour au carnet">‹</button><h2 id="av-heading"></h2><strong>` +
    drop +
    `<b id="av-balance"></b></strong><button type="button" aria-label="Fermer" data-av="close">×</button></header>
    <div class="av-scroll" tabindex="-1"></div>
    <p class="av-notice" role="status" hidden></p>
    <footer><button type="button" data-av="sync" id="adventure-sync"><span id="adventure-status">Enregistré sur cet appareil</span> ›</button><button type="button" data-av="home">Accueil</button></footer>`;
  const party = document.createElement("section");
  party.id = "adventure-party";
  party.hidden = true;
  const optics = document.createElement("div");
  optics.id = "av-optics";
  optics.hidden = true;
  optics.innerHTML =
    '<button data-av="observe">Identifier</button><button data-av="sight">Ranger</button><span role="status"></span>';
  const marker = document.createElement("div");
  marker.id = "av-reticle";
  marker.hidden = true;
  const gap = document.createElement("span");
  gap.className = "av-gap";
  const pack = document.createElement("button");
  pack.type = "button";
  pack.dataset.av = "pack";
  pack.hidden = true;
  controls.append(pack, gap);
  document.body.append(controls, dialog, party, optics, marker);
  let group;
  function enableGroup() {
    group = import("./adventure-party.js")
      .then((m) => {
        m.installParty(command);
        m.updateParty(live);
        return m;
      })
      .catch(() => {
        group = null;
        notice("Cordées momentanément indisponibles.");
      });
  }
  const at = (s) => dialog.querySelector(s),
    content = at(".av-scroll"),
    goal = controls.querySelector(".av-goal");
  let live = null,
    state,
    page = "book",
    remote = "",
    comparisonTarget,
    filter = "",
    serial = 0,
    timer,
    lastIncident,
    lastReport;
  function notice(text) {
    clearTimeout(timer);
    at(".av-notice").textContent = text;
    at(".av-notice").hidden = !text;
    if (text) timer = setTimeout(() => notice(""), 4700);
  }
  let thumbnails;
  function showProducts() {
    thumbnails?.disconnect();
    const canvases = content.querySelectorAll("canvas[data-product]");
    if (!canvases.length) return;
    const rows = page === "shop" ? state.pack.shop : state.pack.items;
    const items = new Map(rows.map(item => [item.id, item]));
    import("./adventure-avatar.js").then(({ thumbnail }) => {
      if (!dialog.open || !canvases[0].isConnected) return;
      // Only draw nearby cards, once each, including after a filter change.
      thumbnails = new IntersectionObserver((entries, observer) => {
        for (const { target, isIntersecting } of entries) {
          if (!isIntersecting || !target.isConnected) continue;
          observer.unobserve(target);
          thumbnail(target, items.get(target.dataset.product));
        }
      }, { root: content, rootMargin: "200px" });
      for (const canvas of canvases) thumbnails.observe(canvas);
    });
  }
  function load(view = page, id = remote, keep = false) {
    const y = keep ? content.scrollTop : 0;
    state = command("info", { view, id });
    if (view !== page || remote !== id) {
      filter = "";
      comparisonTarget = state.journey.pin;
    }
    page = view;
    remote = id;
    const token = ++serial;
    at("#av-heading").textContent = names[page] || "Carnet";
    at("[data-av=back]").hidden = page === "book" || page === "incident";
    at("#av-balance").textContent = state.journey.drops;
    content.innerHTML = renderBook(view, state, filter, command);
    if (!dialog.open) dialog.showModal();
    content.focus({ preventScroll: true });
    content.scrollTop = y;
    showProducts();
    if (page === "map") drawHistory(content, state);
    if (page === "records")
      import("./adventure-records.js")
        .then((m) => {
          if (token === serial) m.records(content, state.records, command, notice);
        })
        .catch(() => notice("Chronos momentanément indisponibles."));
    for (const slot of content.querySelectorAll("[data-preview]")) {
      try {
        slot.innerHTML = routePreview(command("preview", { id: slot.dataset.preview }));
      } catch (e) {
        slot.textContent = e.message;
      }
    }
    const canvas = content.querySelector("canvas[data-model]");
    if (canvas)
      import("./adventure-avatar.js").then((m) => {
        if (token === serial) m.inspect(canvas, state.avatar, state.pack.items);
      });
  }
  function change(op, data, message) {
    command(op, data);
    load(page, remote, true);
    notice(message);
  }
  function preview(item, owned) {
    const wearable = !["meal", "camp"].includes(item.kind);
    content.querySelector(".av-preview")?.remove();
    const card = document.createElement("section");
    card.className = "av-preview";
    card.innerHTML =
      `<h3>` +
      esc(item.name) +
      "</h3>" +
      `<canvas width="800" height="480" tabindex="0" aria-label="${esc(item.name)} en 3D. Glisse ou utilise les flèches pour tourner."></canvas>` +
      "<p>" +
      esc(fact(item)) +
      `</p>` +
      (owned ? "" : '<div class="av-compare"></div>') +
      `<div class="av-actions"><button data-av="cancel">Retour</button>` +
      (wearable ? '<button data-av="try">Essayer</button>' : "") +
      (owned || !state.here?.guarded || remote
        ? ""
        : `<button class="av-primary" data-av="pay" data-id="` +
          esc(item.id) +
          `" ` +
          (!item.available || item.price > state.journey.drops ? "disabled" : "") +
          `>Acheter · ` +
          drops(item.price) +
          `</button>`) +
      `</div>`;
    card.item = item;
    if (!owned) compare(card, item);
    content.prepend(card);
    content.scrollTop = 0;
    inspect(card, false);
  }
  function compare(card, item) {
    const pane = card.querySelector(".av-compare");
    const pay = card.querySelector("[data-av=pay]");
    if (item.owned) {
      pane.textContent = "Déjà dans ton équipement.";
      return;
    }
    const routes = state.offers || [];
    const select = routes.length
      ? `<label>Sortie depuis ta position
          <select><option value="">Équipement seul</option>${routes.map(o =>
            `<option value="${esc(o.id)}" ${o.id === comparisonTarget ? "selected" : ""}>${esc(o.name)} · ${metres(o.distance)}</option>`
          ).join("")}</select></label>` : "";
    const swap = item.replace
      ? `<label><input type="checkbox"> Équiper ce modèle et ranger ${esc(item.replace.name)} en réserve</label>` : "";
    pane.innerHTML = `<h4>Avant et après achat</h4>${swap}${select}<div aria-live="polite"></div>`;
    const result = pane.querySelector("[aria-live]");
    const balance = state.journey.drops - item.price;
    const update = () => {
      const replace = pane.querySelector("input")?.checked ? item.replace.id : undefined;
      const target = pane.querySelector("select")?.value;
      comparisonTarget = target;
      card.querySelector("p").textContent = fact(replace ? { ...item, defaultSlot: "worn" } : item);
      if (pay) pay.disabled = true;
      try {
        const trial = command("compare", { id: item.id, replace, target, hut: remote });
        const reserve = !replace && item.defaultSlot === "reserve" && item.kind !== "meal";
        result.innerHTML = (reserve ? "<p>Livraison en réserve · Aucun effet sur la sortie.</p>" : "") +
          comparison(trial, balance) +
          (!item.available ? "<p>Indisponible pour le moment.</p>" : "");
        if (pay) {
          card.replaceId = replace;
          pay.disabled = !item.available || balance < 0;
        }
      } catch (e) {
        result.textContent = e.message + (target ? " Sélectionne « Équipement seul » pour comparer sans itinéraire." : "");
      }
    };
    pane.addEventListener("change", update);
    update();
  }
  async function inspect(card, tryOn) {
    const { inspect } = await import("./adventure-avatar.js");
    if (!card.isConnected) return;
    const item = card.item;
    inspect(card.querySelector("canvas"), tryOn ? state.avatar : null, [
      { ...item, slot: item.defaultSlot === "hand" || item.slot === "hand" ? "hand" : "worn" },
    ]);
  }
  async function action(e) {
    const el = e.target.closest("[data-av]");
    if (!el || el.disabled) return;
    e.preventDefault();
    e.stopPropagation();
    const { av, id = "", slot, name, mode } = el.dataset;
    notice("");
    try {
      if (av === "close") return dialog.close();
      if (av === "back") return load("book", "");
      if (av === "home") {
        dialog.close();
        location.hash = "accueil";
        return;
      }
      if (av === "sync") return (await import("./adventure-sync.js")).openAdventureSync();
      if (av === "people" || av === "notices" || av === "share") {
        const m = await import("./adventure-presence.js");
        if (av === "share") return m.shareSite(id);
        return m.openPeople(av === "notices" ? "board" : "people");
      }
      if (av === "sight") {
        command("sight");
        optics.querySelector("span").textContent = "";
        return dialog.close();
      }
      if (av === "observe") {
        let result;
        try {
          const target = command("observe");
          result = target.name + " · " + (target.access.reason || target.access.level);
        } catch (e) {
          result = e.message;
        }
        optics.querySelector("span").textContent = result;
        return;
      }
      if (av === "identify") return change("identify", { id }, "Repère ajouté à ta carte.");
      if (av === "suggest") {
        if (live.journal.incident) return load("incident", "");
        if (live.journal.camp) return load("pack", "");
        if (live.journal.effect || live.journal.waiting) return load("book", "");
        if (live.journal.rest?.kind === "recovery") return load("report", "");
        if (live.journal.rest || live.journal.busy) return load("book", "");
        if (live.journal.guarded) return load("refuge", "");
        return load("start", "");
      }
      if (av === "buy" || av === "inspect") {
        const item = (av === "buy" ? state.pack.shop : state.pack.items).find((row) => row.id === id);
        if (item) preview(item, av === "inspect");
        return;
      }
      if (av === "try") {
        const card = el.closest(".av-preview");
        const on = el.textContent === "Essayer";
        el.textContent = on ? "Voir l’objet" : "Essayer";
        return inspect(card, on);
      }
      if (av === "cancel") return el.closest(".av-preview").remove();
      if (av === "pay") {
        const item = state.pack.shop.find((row) => row.id === id);
        command("buy", { id, replace: el.closest(".av-preview").replaceId });
        load("pack", "");
        return notice(item.name + " · " + drops(item.price) + " dépensées");
      }
      if (av === "route") {
        const route = command("preview", { id });
        content.querySelector(".av-preview")?.remove();
        const card = document.createElement("section");
        card.className = "av-preview";
        card.innerHTML =
          "<h3>" +
          esc(route.name) +
          "</h3>" +
          routePreview(route) +
          '<div class="av-actions"><button data-av="cancel">Retour</button>' +
          '<button class="av-primary" data-av="gps" data-id="' +
          esc(id) +
          '">' +
          (route.access?.reason ? "Approcher au GPS" : "Lancer le GPS") +
          "</button></div>";
        content.prepend(card);
        content.scrollTop = 0;
        return;
      }
      if (av === "gps") {
        command("gps", { id });
        if (live.paused) document.getElementById("rh-pause").click();
        return dialog.close();
      }
      if (av === "stop") {
        document.querySelector('[data-h="stop-walk"]').click();
        return dialog.close();
      }
      if (av === "pitch") {
        command(av, { id });
        return dialog.close();
      }
      if (av === "fold")
        return change(av, { id }, state.status.camp?.remaining ? "Montage annulé." : "Abri replié.");
      if (av === "sleep" || av === "nap" || av === "camp-sleep") {
        command(av, av === "camp-sleep" ? { id } : {});
        return dialog.close();
      }
      if (av === "call") {
        command("rescue", { fee: state.journey.rescueCost, destination: state.journey.destination.id });
        return dialog.close();
      }
      if (av === "rename") {
        const { createAvatar } = await import("./adventure-avatar.js");
        const avatar = await createAvatar(state.avatar);
        if (avatar) change("avatar", { avatar }, "Pseudo enregistré.");
        return;
      }
      if (av === "pin") return change("pin", { id }, id ? "Objectif épinglé." : "Objectif retiré.");
      if (av === "decide") {
        command("decide", { choice: id });
        return dialog.close();
      }
      if (av === "serve") {
        const meal = state.pack.shop.find(i => i.id === id && i.kind === "meal");
        if (!meal) return;
        return change("buy", { id }, meal.name + " · " + meal.carbsG + " g à digérer. Repose-toi pour reconstituer tes réserves.");
      }
      if (av === "cup") return change("cup", {}, "Eau du refuge · absorption en cours.");
      if (av === "save")
        return change(av, { name: at("#av-config").value.trim() }, "Configuration enregistrée.");
      if (av === "filter") {
        filter = id;
        at(".av-catalogue").innerHTML = storeRows(state, filter);
        showProducts();
        for (const b of content.querySelectorAll("[data-av=filter]"))
          b.setAttribute("aria-pressed", b.dataset.id === id ? "true" : "false");
        return;
      }
      if (av === "history") {
        drawHistory(content, state);
        return;
      }
      if (["fill", "drink", "move", "eat", "light", "battery", "blanket", "load"].includes(av)) {
        return change(
          av,
          { id, slot, name, mode: mode == null ? undefined : Number(mode) },
          {
            fill: "Contenants remplis.",
            drink: "Gorgée prise.",
            eat: el.dataset.mix ? "Boisson préparée. Bois pour absorber les glucides." : "Apport enregistré.",
            load: "Configuration rappelée.",
            battery: "Batterie remplacée.",
            blanket: "Couverture dépliée. Tu te réchauffes progressivement.",
            light: "Éclairage réglé.",
            move: "Emplacement modifié.",
          }[av],
        );
      }
      if (Object.hasOwn(names, av)) load(av, id);
    } catch (error) {
      if (!dialog.open) load("book", "");
      notice(error.message);
    }
  }
  dialog.addEventListener("click", action);
  controls.addEventListener("click", action);
  optics.addEventListener("click", action);
  dialog.addEventListener("input", (e) => {
    if (e.target.matches(".av-search")) at(".av-results").innerHTML = searchPlaces(state, e.target.value);
  });
  dialog.addEventListener("keydown", (event) => event.stopPropagation());
  dialog.addEventListener("close", () => {
    ++serial;
    thumbnails?.disconnect();
    notice("");
  });
  dialog.addEventListener("change", (e) => {
    if (e.target.closest(".av-map")) drawHistory(content, state);
  });
  return (s) => {
    const changeSession = !!live?.journal !== !!s?.journal;
    live = s;
    if (changeSession && group) group.then((m) => m?.updateParty(s));
    if (!s?.journal || !s.adventure) {
      marker.hidden = optics.hidden = true;
      controls.hidden = true;
      if (dialog.open) dialog.close();
      lastIncident = lastReport = null;
      return;
    }
    const j = s.journal;
    if (!group) enableGroup();
    controls.hidden = false;
    marker.hidden = optics.hidden = !j.sight;
    const labelPack = packStatus(j);
    pack.hidden = !labelPack;
    pack.textContent = labelPack;
    pack.title = j.cold?.alert ? j.cold.effect + " " + j.cold.advice : "Équipement";
    pack.classList.toggle("av-low", !!j.cold?.danger || (j.lampPct != null && j.lampPct <= 20));
    gap.hidden = !j.ghost;
    gap.textContent = j.ghost || "";
    if (j.sight) optics.querySelector("button").textContent = "Identifier ×" + j.sight;
    const label = nextStep(j, s.walkRemaining);
    goal.hidden = !label;
    goal.textContent = label;
    controls.querySelector("b").textContent = j.drops;
    if (j.incident && !lastIncident) load("incident", "");
    lastIncident = j.incident;
    if (lastReport === "sleep" && !j.rest) load("report", "");
    lastReport = j.rest?.kind;
    if (dialog.open) {
      at("#av-balance").textContent = j.drops;
      if (at(".av-remain")) at(".av-remain").textContent = j.rest ? clock(j.rest.remaining) : "Terminé";
      const countdown = at("[data-camp-time]");
      if (countdown && j.camp?.remaining) countdown.textContent = clock(Math.ceil(j.camp.remaining / 3.25));
      const campChanged = page === "pack" && (state.status.camp?.id !== j.camp?.id ||
        !!state.status.camp?.remaining !== !!j.camp?.remaining);
      const coldChanged = page === "pack" && (state.status.cold?.label !== j.cold?.label ||
        !!state.status.cold?.blanket !== !!j.cold?.blanket);
      if (campChanged || coldChanged || state?.status?.at !== j.at || (state?.status?.busy && !j.busy)) load(page, remote, true);
    }
  };
}
