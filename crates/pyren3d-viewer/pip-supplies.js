// Pick by inventory ID, never by position. A pocket can change while the
// floating window is open. The simulation owns access times and absorption.
export function supplies(quick, kind) {
  const items = quick?.equipment?.items || [];
  const quickIds = new Set(items.filter(i => i.quick || i.hose || i.slot === "hand").map(i => i.id));
  const options = kind === "drink"
    ? items.filter(i => i.kind === "bottle" && i.qty > 0).map(i => ({
        id: i.id, empty: !i.waterMl, risk: !!i.untreated,
        label: i.name + " · " + i.waterMl + " ml" + (i.untreated ? " · Eau non traitée" : ""),
      }))
    : (quick?.portions || []).filter(p => p.id && p.count > 0).map(p => ({
        id: p.id, label: p.name + " ×" + p.count + " · " + Math.round(p.g) + " g de glucides",
      }));
  const rank = item => (item.empty ? 4 : 0) + (item.risk ? 2 : 0) + (quickIds.has(item.id) ? 0 : 1);
  return options.sort((a, b) => rank(a) - rank(b));
}

export function supplyBlock(state) {
  if (!state?.adventure || !state.quick || !state.free) return "Action indisponible";
  if (state.paused) return "Reprends la marche pour agir";
  if (state.journal?.distress || state.journal?.incident) return "Décision en attente";
  return state.quick.busy ? "Action en cours" : "";
}

export function mountSupplies(doc, { readAdventure, consume }) {
  const menu = doc.querySelector(".supply-menu");
  const toast = doc.querySelector(".supply-note");
  const selected = {};
  const gauges = { drink: doc.querySelector(".water"), eat: doc.querySelector(".energy") };
  const names = { drink: "Boire", eat: "Manger" };
  const empty = { drink: "Aucune eau disponible", eat: "Aucune portion disponible" };
  let timeout, lastUse = -Infinity, menuKind, menuStock;

  function notify(message) {
    toast.textContent = message;
    doc.defaultView.clearTimeout(timeout);
    timeout = doc.defaultView.setTimeout(() => { toast.textContent = ""; }, 2700);
  }

  function show(kind, options, risky) {
    if (!options.length) return notify(empty[kind]);
    menuKind = kind;
    menuStock = JSON.stringify(options);
    const heading = risky ? "Eau non traitée · Risque de nausée"
      : kind === "drink" ? "Choisir une flasque" : "Choisir un aliment";
    menu.querySelector("h2").textContent = heading;
    const list = menu.querySelector("div");
    list.replaceChildren();
    for (const item of risky ? [risky] : options) {
      const row = doc.createElement("button");
      row.type = "button";
      row.textContent = risky ? "Boire quand même" : item.label;
      row.disabled = !!item.empty;
      if (!risky) row.setAttribute("aria-pressed", String(item.id === (selected[kind] ?? options[0].id)));
      row.onclick = () => {
        menu.close();
        if (risky) return use(kind, item.id, true);
        selected[kind] = item.id;
        notify(item.label + " · Clic pour " + names[kind].toLowerCase());
      };
      list.append(row);
    }
    menu.showModal();
  }

  function use(kind, id, confirmed = false) {
    const state = readAdventure();
    const blocked = supplyBlock(state);
    if (blocked) return notify(blocked);
    const options = supplies(state.quick, kind);
    const item = id == null ? options[0] : options.find(option => option.id === id);
    if (!item || item.empty) {
      if (options.some(o => !o.empty)) return show(kind, options);
      return notify(empty[kind]);
    }
    if (item.risk && !confirmed) return show(kind, options, item);
    const now = performance.now();
    if (now - lastUse < 450) return;
    lastUse = now;
    try {
      const message = consume(kind, item.id);
      notify(message);
    } catch (error) {
      notify(error.message);
    }
  }

  for (const [kind, button] of Object.entries(gauges)) {
    button.onclick = event => {
      if (event.detail <= 1) use(kind, selected[kind]);
    };
    button.oncontextmenu = event => {
      event.preventDefault();
      const state = readAdventure();
      if (state?.adventure) show(kind, supplies(state.quick, kind));
    };
  }
  menu.querySelector("button").onclick = () => menu.close();
  menu.onclick = event => { if (event.target === menu) menu.close(); };

  return state => {
    if (!state.adventure) return;
    for (const [kind, button] of Object.entries(gauges)) {
      const options = supplies(state.quick, kind);
      if (menu.open && menuKind === kind && (state.blocked || JSON.stringify(options) !== menuStock)) menu.close();
      const id = selected[kind];
      const item = id == null ? options[0] : options.find(o => o.id === id);
      const label = item && !item.empty ? names[kind] + " · " + item.label :
        options.some(o => !o.empty) ? "Sélection épuisée" : empty[kind];
      const title = label + " · Clic droit pour choisir";
      if (button.title !== title) {
        button.title = title;
        button.setAttribute("aria-label", title);
      }
    }
  };
}
