export function finishStats({ time, meters, ascent }) {
  const seconds = Math.floor(time);
  const number = (n) => Math.round(n).toLocaleString("fr-FR");
  const distance = meters < 1000 ? number(meters) + " m" : (meters / 1000).toFixed(1).replace(".", ",") + " km";
  return {
    time: [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map((v) => String(v).padStart(2, "0")).join(":"),
    route: distance + " · " + number(ascent) + " m D+",
  };
}

// A single full-screen layer over the real terrain. The caller owns the clock
// and restores its own controls once the shot is over.
export function raceShot() {
  let layer, skip;
  function keydown(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    event.stopImmediatePropagation();
    if (["Escape", "Enter", " "].includes(event.key)) {
      event.preventDefault();
      if (!event.repeat) skip?.();
    }
  }
  function clear() {
    if (!layer) return;
    window.removeEventListener("keydown", keydown, true);
    layer.close();
    layer.remove();
    layer = skip = null;
    delete document.body.dataset.raceShot;
  }
  function show(mode) {
    clear();
    document.body.dataset.raceShot = mode;
    // A native modal keeps the shot interactive even over an open gauge.
    layer = document.createElement("dialog");
    layer.id = "race-shot";
    layer.lang = "fr";
    layer.setAttribute("aria-label", mode === "start" ? "Départ" : "Arrivée");
    layer.oncancel = (event) => {
      event.preventDefault();
      skip?.();
    };
    document.body.append(layer);
    window.addEventListener("keydown", keydown, true);
  }
  return {
    start(remaining) {
      if (!layer) {
        show("start");
        layer.innerHTML = '<strong role="timer"></strong>';
        layer.showModal();
      }
      const label = remaining ? String(remaining) : "Partez !";
      if (layer.firstChild.textContent !== label) layer.firstChild.textContent = label;
    },
    finish(result, onSkip) {
      const stats = finishStats(result);
      show("finish");
      layer.innerHTML = `<span class="shot-result"><b>Arrivée</b><strong></strong><span></span></span>
        <button type="button" class="shot-skip">Passer <span aria-hidden="true">›</span></button>`;
      layer.querySelector("strong").textContent = stats.time;
      layer.querySelector(".shot-result span").textContent = stats.route;
      layer.onclick = skip = onSkip;
      layer.showModal();
    },
    clear,
  };
}

// Print both faces of the inflatable gate from the game's own type and badge.
// The upper row unwraps the crossbars. The lower row shares the uprights,
// bends and aid station fabrics in one texture.
let printing;
export function gatePrint() {
  if (!printing) {
    const badge = new Image();
    badge.src = "/assets/app/logo.webp";
    printing = { badge, ready: false };
    Promise.allSettled([badge.decode(), document.fonts.load('600 122px "Barlow Condensed"')])
      .then(() => { printing.ready = true; });
  }
  if (!printing.ready) return;
  const canvas = document.createElement("canvas");
  canvas.width = 2048;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  const ink = "#0e2943", frost = "#fff7e9", blue = "#26547a";
  function band(x, y, w, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  }
  function shape(color, ...points) {
    ctx.fillStyle = color;
    ctx.beginPath();
    for (const [x, y] of points) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fill();
  }
  function contours(x, y, color) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    for (let r = 30; r < 400; r += 14) {
      ctx.beginPath();
      for (let j = 0; j <= 100; j++) {
        const a = j * Math.PI / 50;
        const t = r * (1 + 0.16 * Math.cos(a * 3 + r / 95) + 0.08 * Math.sin(a * 5));
        ctx.lineTo(x + t * Math.cos(a), y + 0.72 * t * Math.sin(a));
      }
      ctx.stroke();
    }
  }
  function label(text, x, y, size, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.transform(1, 0, -0.085, 1, 0, 0);
    ctx.font = '600 ' + size + 'px "Barlow Condensed", sans-serif';
    ctx.fillStyle = ctx.strokeStyle = color;
    ctx.letterSpacing = (size * 0.065) + "px";
    ctx.textAlign = "center";
    ctx.lineWidth = size / 23;
    ctx.lineJoin = "round";
    ctx.strokeText(text, 0, size * 0.35);
    ctx.fillText(text, 0, size * 0.35);
    ctx.restore();
  }
  function snowLine() {
    shape("#88a8c6", [0,300],[67,344],[156,286],[172,310],[197,302],[256,328],[256,512],[0,512]);
    shape("#3c6588", [0,336],[40,358],[97,310],[118,329],[134,320],[175,353],[256,304],[256,512],[0,512]);
    shape(frost, [63,339],[97,310],[118,329],[134,320],[161,342],[133,334],[108,357],[114,339],[97,325]);
    shape(ink, [0,379],[53,364],[125,391],[188,355],[214,364],[256,331],[256,512],[0,512]);
  }
  band(0, 0, canvas.width, canvas.height, frost);
  for (const end of [0, 1]) {
    ctx.save();
    ctx.translate(end * 1024, 0);
    ctx.beginPath();
    ctx.rect(0, 0, 1024, 256);
    ctx.clip();
    band(0, 0, 1024, 256, frost);
    contours(0, 215, "#dddeda");
    contours(1024, 215, "#dddeda");
    // Taper the topographic print towards the centre of the banner.
    const fade = ctx.createLinearGradient(0, 0, 1024, 0);
    for (const [at, alpha] of [[0,"00"],[0.34,"ff"],[0.66,"ff"],[1,"00"]])
      fade.addColorStop(at, frost + alpha);
    band(0, 0, 1024, 256, fade);
    for (const y of [16, 236]) band(0, y, 1024, 4, blue);
    for (const x of [120, 904]) {
      // Use the mountain scene above the wordmark. The name runs down the posts.
      if (printing.badge.naturalWidth)
        ctx.drawImage(printing.badge, 100, 40, 568, 520, x - 82, 47, 164, 162);
    }
    label(end ? "ARRIVÉE" : "DÉPART", 512, 132, 134, ink);
    if (end) {
      for (const x of [212, 764]) for (let i = 0; i < 3; i++)
        for (let j = 0; j < 4; j++) if ((i + j) % 2 === 0)
          band(x + i * 16, 96 + j * 16, 16, 16, "#87a2ba");
    }
    ctx.restore();
    // The diagonal seams join the ivory crossbar to the blue sleeves.
    ctx.save();
    ctx.translate(end * 512 + 256, 256);
    band(0, 0, 256, 256, frost);
    for (const [y, color] of [[64, "#8ba6bf"], [80, frost], [94, blue], [134, ink]])
      shape(color, [0,y-57], [256,y+57], [256,256], [0,256]);
    ctx.restore();
    ctx.save();
    ctx.translate(end * 512, 256);
    ctx.scale(1, 0.5);
    ctx.beginPath();
    ctx.rect(0, 0, 256, 512);
    ctx.clip();
    band(0, 0, 256, 512, ink);
    contours(64, 18, "#1c435f");
    ctx.save();
    ctx.translate(128, 154);
    ctx.rotate(-Math.PI / 2);
    label("HÉRISSON", 0, 0, 56, frost);
    ctx.restore();
    // A snow line wraps around the ballast at the foot of the arch.
    snowLine();
    band(0, 451, 256, 5, "#4a6680");
    ctx.restore();
  }

  // Leave six pixels of plain fabric around each print for the mipmaps.
  const orange = "#ff581d";
  function panel(x, y, w, h, color, draw) {
    ctx.save();
    ctx.translate(x, y);
    band(0, 0, w, h, color);
    ctx.beginPath();
    ctx.rect(6, 6, w - 12, h - 12);
    ctx.clip();
    draw();
    ctx.restore();
  }
  function fadeCenter(x, h, color) {
    const fade = ctx.createLinearGradient(x, 0, 768 - x, 0);
    for (const [at, alpha] of [[0,"00"],[0.2,"ff"],[0.8,"ff"],[1,"00"]])
      fade.addColorStop(at, color + alpha);
    band(x, 0, 768 - 2 * x, h, fade);
  }
  panel(1024, 256, 768, 144, frost, () => {
    for (const x of [88, 680]) {
      contours(x, 100, "#e5e3d9");
      if (printing.badge.naturalWidth)
        ctx.drawImage(printing.badge, 100, 40, 568, 520, x - 56, 20, 112, 104);
    }
    fadeCenter(144, 144, frost);
    band(0, 8, 768, 5, ink);
    band(0, 130, 768, 6, orange);
    label("RAVITO", 384, 72, 132, ink);
  });
  panel(1024, 400, 768, 112, ink, () => {
    for (const side of [1, -1]) {
      ctx.save();
      ctx.translate(side === 1 ? 0 : 768, -202);
      ctx.scale(side, 0.75);
      snowLine();
      ctx.restore();
    }
    fadeCenter(165, 112, ink);
    // Compensate for the 3.30 × 0.70 m counter front.
    ctx.translate(384, 60);
    ctx.scale(1.45, 1);
    label("HÉRISSON", 0, 0, 70, frost);
  });
  panel(1792, 256, 256, 256, ink, () => {
    // Draw the 0.75 × 2 m flag in its physical proportions.
    ctx.scale(1, 0.75 / 2);
    contours(48, 132, "#1c435f");
    ctx.fillStyle = frost;
    ctx.beginPath();
    ctx.moveTo(128, 104);
    ctx.bezierCurveTo(111, 152, 49, 201, 49, 253);
    ctx.arc(128, 253, 79, Math.PI, 0, true);
    ctx.bezierCurveTo(207, 201, 145, 152, 128, 104);
    ctx.fill();
    ctx.fillStyle = blue;
    ctx.beginPath();
    ctx.arc(128, 253, 55, Math.PI / 2, Math.PI);
    ctx.quadraticCurveTo(90, 291, 128, 308);
    ctx.fill();
    ctx.translate(0, 152);
    snowLine();
    band(0, 451, 256, 16, orange);
  });
  return new Uint8Array(ctx.getImageData(0, 0, canvas.width, canvas.height).data.buffer);
}
