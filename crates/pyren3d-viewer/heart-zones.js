// A boundary is the first whole bpm in the next zone, as in HrZones.
export function zoneRows(starts, max) {
  return starts.map((start, i) => [start, i === 4 ? Math.round(max) : starts[i + 1] - 1]);
}

export function moveStart(starts, i, value, max) {
  const lower = i ? starts[i - 1] + 1 : 30;
  const upper = i === 4 ? Math.round(max) : starts[i + 1] - 1;
  return starts.with(i, Math.min(upper, Math.max(lower, Math.round(value))));
}

export function zonesMarkup() {
  return `<section class="runner-zones">
    <input type="hidden" id="pf-zones"><div class="runner-zone-title"><h2>Zones cardiaques</h2>
      <select aria-label="Calcul des zones">
        <option value="reserve">Réserve</option><option value="max">% FC max</option>
        <option value="custom">Personnalisées</option>
      </select>
    </div>
    <p class="zone-note"></p>
    <div class="runner-zone-grid">
      <div>
        <div class="runner-band"></div>
        <div class="runner-rows"></div>
      </div>
      <aside>
        <h3></h3>
        <div class="runner-step">
          <button data-step="-1" aria-label="Diminuer d’un bpm">−</button>
          <input type="number" id="zone-bound" aria-label="Début de zone en bpm" required>
          <span>bpm</span><button data-step="1" aria-label="Augmenter d’un bpm">+</button>
        </div>
        <p></p>
      </aside>
    </div>
  </section>`;
}

export function mountZones(host, initial, onChange) {
  let index = 2, max, custom, presets;
  const select = host.querySelector("select");
  const grid = host.querySelector(".runner-zone-grid");
  const note = host.querySelector(".zone-note");
  const starts = () => select.value === "custom" ? custom : presets?.[select.value];
  const band = host.querySelector(".runner-band");
  const rows = host.querySelector(".runner-rows");
  const input = host.querySelector("#zone-bound");
  for (let i = 0; i < 5; i++) {
    const name = "Z" + (i + 1);
    band.insertAdjacentHTML("beforeend", `<span>${name}</span>`);
    rows.insertAdjacentHTML("beforeend", `<button data-index="${i}">${name}<span></span></button>`);
  }
  // Keep the focused range alive while dragging. The band and table follow it.
  function display() {
    const bounds = starts();
    const ready = bounds && bounds[0] >= 30 && bounds[4] <= max
      && bounds.every((b, i) => !i || bounds[i - 1] < b);
    grid.hidden = !ready;
    note.hidden = !!ready;
    if (!ready) {
      note.textContent = !bounds
        ? "Renseigne ta FC maximale et ta FC au repos pour calculer tes zones."
        : "Ces limites dépassent la FC maximale. Choisis un mode de calcul pour les ajuster.";
      return;
    }
    const ranges = zoneRows(bounds, max);
    ranges.forEach(([low, high], i) => {
      const row = rows.children[i];
      row.lastElementChild.textContent = low + " à " + high + " bpm";
      row.setAttribute("aria-pressed", i === index);
      band.children[i].style.flexGrow = high - low + 1;
      const share = (high - low + 1) / (max + 1 - bounds[0]);
      band.children[i].textContent = share < 0.05 ? "" : "Z" + (i + 1);
      band.children[i].toggleAttribute("data-narrow", share < 0.13);
    });
    input.value = bounds[index];
    input.min = index ? bounds[index - 1] + 1 : 30;
    input.max = index === 4 ? max : bounds[index + 1] - 1;
    host.querySelector("[data-step='-1']").disabled = input.value === input.min;
    host.querySelector("[data-step='1']").disabled = input.value === input.max;
    host.querySelector("h3").textContent = "Début de Z" + (index + 1);
    host.querySelector("aside p").textContent = index
      ? `La zone ${index} se termine à ${bounds[index] - 1} bpm.`
      : `Sous la zone 1, jusqu’à ${bounds[0] - 1} bpm.`;
    band.querySelectorAll("input").forEach((slider, i) => {
      slider.min = bounds[0];
      slider.max = max + 1;
      slider.value = bounds[i + 1];
      slider.setAttribute("aria-valuetext", slider.value + " bpm");
    });
  }
  function change(i, value) {
    index = i;
    custom = moveStart(starts(), i, value, max);
    select.value = "custom";
    display();
    onChange({ custom });
  }
  for (let i = 1; i < 5; i++) {
    const slider = document.createElement("input");
    slider.type = "range";
    slider.setAttribute("aria-label", "Début de zone " + (i + 1));
    slider.onfocus = () => { index = i; display(); };
    slider.oninput = () => change(i, slider.valueAsNumber);
    band.append(slider);
  }
  select.onchange = () => {
    if (select.value === "custom" && (!custom || custom[4] > max)) custom = presets.max;
    display();
    onChange(select.value === "custom" ? { custom } : select.value);
  };
  rows.onclick = (event) => {
    const row = event.target.closest("button");
    if (row) { index = +row.dataset.index; display(); }
  };
  input.onchange = () => input.value ? change(index, input.valueAsNumber) : display();
  host.querySelectorAll("[data-step]").forEach((btn) => {
    btn.onclick = () => change(index, starts()[index] + Number(btn.dataset.step));
  });
  function update(data) {
    max = Math.round(data?.max);
    presets = data?.starts;
    const mode = data?.mode ?? "reserve";
    select.disabled = !data;
    select.value = typeof mode === "string" ? mode : "custom";
    custom = mode.custom;
    display();
  }
  update(initial);
  return update;
}
