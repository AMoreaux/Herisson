// The viewer owns the clock. The controls only read it or request a change.
export function parenthese() {
  const film = document.createElement("dialog");
  film.id = "parenthese";
  film.setAttribute("aria-label", "Avant que le monde ne s’éveille");
  film.innerHTML = `
    <header>
      <small>Parenthèses &nbsp; / &nbsp; 01</small>
      <h1>Avant que le monde<br>ne s’éveille</h1>
      <p>Refuge de Vénasque · 4 h 30</p>
      <button data-start disabled>Préparation du sentier…</button>
    </header>
    <div class="ph-controls">
      <button data-toggle aria-keyshortcuts="Space">Pause</button>
      <input type="range" min="0" max="720" step="1" value="0" aria-label="Position dans le récit">
      <time></time>
      <button data-free>Explorer ici</button>
    </div>
    <button data-home>Accueil</button>`;
  document.body.append(film);
  const el = selector => film.querySelector(selector);
  const start = el("[data-start]"), toggle = el("[data-toggle]"), slider = el("input");
  const send = (value, seconds) => JSON.parse(window.pyren3dCourse(JSON.stringify({
    action: "hud-control", name: "parenthese", value, seconds,
  })));
  const clock = seconds => Math.floor(seconds/60) + ":" + String(Math.floor(seconds%60)).padStart(2,"0");
  let ready = false, begun = false, paused = true, done = false, timer, hide;
  const signal = new AbortController();
  const wake = () => {
    clearTimeout(hide);
    film.classList.remove("ph-quiet");
    if (begun && !done) hide = setTimeout(() => film.classList.add("ph-quiet"), 2000);
  };
  function destroy() {
    clearInterval(timer);
    clearTimeout(hide);
    signal.abort();
    if (ready) send(location.hash === "#vallee" ? "stop" : "leave");
    film.close();
    film.remove();
  }
  function update(state) {
    if (state.error) {
      clearInterval(timer);
      start.textContent = "Retour à l’accueil";
      el("p").textContent = state.error;
      start.disabled = false;
      start.onclick = () => location.replace("#accueil");
      clearTimeout(hide);
      film.className = "";
      return;
    }
    if (state.loading) return;
    ready = true;
    start.disabled = false;
    const wasDone = done;
    done = state.time >= state.duration;
    paused = state.paused;
    film.classList.toggle("ph-ended", done);
    film.classList.toggle("ph-paused", paused);
    film.style.setProperty("--black", String(Math.max(0, (state.time - state.duration+6)/6)));
    start.textContent = done ? "Revoir le récit" : "Lancer le récit · 12 min";
    toggle.textContent = paused ? "Reprendre" : "Pause";
    el("p").textContent = done ? "Port de Vénasque · 7 h 37" : "Refuge de Vénasque · 4 h 30";
    slider.max = state.duration;
    if (!slider.matches(":active")) slider.value = Math.floor(state.time);
    slider.setAttribute("aria-valuetext", clock(state.time));
    el("time").textContent = clock(state.time);
    if (done !== wasDone) wake();
  }
  function play() {
    if (!ready) return;
    begun = true;
    film.classList.add("ph-begun");
    update(send(paused ? "play" : "pause"));
    film.focus();
    wake();
  }
  start.onclick = toggle.onclick = play;
  el("[data-home]").onclick = () => location.replace("#accueil");
  el("[data-free]").onclick = () => location.replace("#vallee");
  slider.oninput = () => { update(send("seek", +slider.value)); wake(); };
  film.oncancel = e => {
    e.preventDefault();
    location.replace(begun ? "#vallee" : "#accueil");
  };
  let lastX, lastY;
  film.onpointermove = e => {
    if (e.clientX === lastX && e.clientY === lastY) return;
    lastX = e.clientX;
    lastY = e.clientY;
    wake();
  };
  film.onpointerdown = film.onfocusin = wake;
  window.addEventListener("keydown", e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    wake();
    if (e.code === "Space" && !e.target.closest("button")) {
      e.preventDefault();
      if (!e.repeat) play();
    }
    e.stopImmediatePropagation();
  }, {capture:true, signal:signal.signal});
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && ready && !paused) update(send("pause"));
  }, {signal:signal.signal});
  film.showModal();
  timer = setInterval(() => update(send(ready ? "status" : "prepare")), 200);
  return destroy;
}
