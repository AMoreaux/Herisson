import { canWake, clock, setText } from "./adventure-ui.js";
import { massifHour } from "./adventure-hud.js";

// The same viewpoint is cropped around the hearth or window on narrow screens.
const repeat = (count, draw) => Array.from({ length: count }, (_, i) => draw(i)).join("");
const path = (d, fill) => `<path d="${d}" fill="${fill}"/>`;
const box = (x, y, w, h, fill) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
const glow = (id, x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="url(#rest-${id})"/>`;

function cabin(night) {
  const boards = night ? ["#252438","#30293c","#242235"] : ["#59312a","#693929","#512b24"];
  return repeat(16, i => `<g transform="translate(0 ${i*52})">
    ${box(0,0,1280,49,boards[i%3])}
    ${box(0,0,1280,3,"#ffbe8020")}
    ${repeat(6, j => path(`M${(j*253+i*109)%1350-140} ${8+(i*j*7)%34}q75 -5 212 1l-150 2Z`, "#120c1e39"))}
  </g>`) + repeat(2, i => `<g transform="translate(${i*1280} 0) scale(${i?-1:1} 1)">
    ${box(177,0,78,800,"#15101c")}${box(185,0,54,800,boards[0])}
    ${path("M0 0H120L426 294V361L0 67Z", "#17131e")}
    ${path("M0 0H90L426 319V346Z",boards[1])}
  </g>`);
}

function hearth() {
  const stones = ["#614039","#755044","#4d3433","#61403d"];
  return `${box(380,0,520,600,"#2b1c22")}
    ${repeat(12, i => repeat(4, j => {
      const x = 384+j*127, y = 52*i;
      return path(`M${x+4} ${y}l116 2 4 38-7 7-111 -1-6-8Z`, stones[(i*3+j+i*j)%4]);
    }))}
    ${box(433,257,414,307,"#25141b")}${box(450,269,380,267,"#130f1a")}
    ${box(334,212,612,48,"#311c20")}${box(326,202,628,36,"#80432c")}${box(326,202,628,5,"#c57a45")}
    ${box(323,546,634,66,"#311a1c")}${box(323,546,634,12,"#bc6535")}
    ${repeat(2, i => `<g transform="translate(${i*1280} 0) scale(${i?-1:1} 1)">
      ${repeat(6, j=>`<circle cx="${145+j%3*65+Math.floor(j/3)*22}" cy="${554-60*Math.floor(j/3)}" r="31" fill="#84462d" stroke="#291723" stroke-width="7"/>
        <circle cx="${145+j%3*65+Math.floor(j/3)*22}" cy="${554-60*Math.floor(j/3)}" r="17" fill="none" stroke="#543328" stroke-width="3"/>`)}
      ${path("M226 169v89l-18 25v45h46v-45l-18-25v-89Z","#160f1c")}
      ${box(214,286,34,32,"#ffbb64")}${glow("fire",231,304,105)}
    </g>`)}
    <g class="rest-flicker">${glow("fire",640,480,455)}</g>
    ${repeat(11, i => `<g transform="translate(${502+i*27} 520) scale(${.55+(i%3)*.2} ${.43+Math.sin(i*.31)*.52})">
      <g class="rest-flame" style="--delay:-${i*.37}s;--cycle:${1.12+(i%5)*.23}s">
      ${path("M-45 0Q-61-57-30-102L-24-73Q-4-123-22-191Q51-119 23-61L48-88Q60-33 41 0Z","#ff6925")}
      ${path("M-28 0Q-43-36-16-67Q-18-35 3-58L14-112Q48-18 26 0Z","#ffcc53")}
      ${path("M-14 0L6-56L19 0Z","#fff3b1")}</g></g>`)}
    ${repeat(22,i=>`<circle class="rest-ember" cx="${515+(i*79)%250}" cy="500" r="${1+i%3}" fill="#ffdb7f" style="--delay:-${i*.61}s;--cycle:${2+i%4*.4}s"/>`)}
    ${path("M468 497L735 527L750 557H481Z","#41191a")}${path("M475 493L743 521L728 531L467 501Z","#ff8a36")}
    ${path("M604 536L782 483L807 513L658 555Z","#28121b")}${path("M605 536L780 480L792 488L619 543Z","#c95723")}
    ${glow("fire",630,487,144)}`;
}

function dormitory() {
  return `${box(365,82,550,493,"#110f1c")}${box(389,102,502,444,"url(#rest-sky)")}
    ${repeat(86,i=>`<circle class="rest-star" cx="${396+(i*113)%480}" cy="${114+(i*i*31)%229}" r="${.6+i%4*.45}" fill="#fff" style="--delay:-${i*.41}s"/>`)}
    <g class="rest-moon">${glow("moon",702,224,120)}<circle cx="702" cy="224" r="32" fill="#ffefd0"/></g>
    ${box(389,102,502,444,"url(#rest-day)").replace("<rect",'<rect class="rest-daylight"')}
    ${path("M389 378L468 286L523 336L598 252L710 371L782 317L830 361L891 285V546H389Z","#536887")}
    ${path("M523 336L598 252L665 323L612 297L626 326L584 293L565 316L566 301Z","#d3deec")}
    ${path("M598 252L710 371L637 352L612 297L665 323Z","#36415f")}
    ${path("M389 345L534 418L667 361L746 393L891 318V546H389Z","#223351")}
    ${repeat(35,i=>`<g transform="translate(${402+i*14} 546) scale(${.42+Math.abs(i-18)*.033+(i%4)*.11})">
      ${path("M0-130L-19-78H-11L-28-39H-17L-34 0H34L17-39H28L11-78H19Z","#101e34")}</g>`)}
    ${box(632,100,16,450,"#191625")}${box(388,373,506,15,"#191625")}
    ${box(342,546,596,30,"#16111e")}${box(342,546,596,7,"#685265")}
    ${repeat(2,i=>`<g transform="translate(${1280*i} 0) scale(${i?-1:1} 1)">
      ${path("M340 85H497Q469 344 417 422L460 544H329Z","#653642")}
      ${path("M383 85H458L398 422L429 544H375Z","#41243a")}
      ${box(0,360,262,46,"#100e1a")}${box(0,311,262,48,"#47435d")}
      ${box(259,58,50,680,"#110e18")}${box(258,60,8,650,"#6e4840")}
    </g>`)}
    ${box(735,478,44,66,"#251c29")}${box(741,490,32,41,"#ffcb71")}
    <g class="rest-flicker">${glow("fire",757,512,151)}</g>`;
}

export function restScene(kind) {
  const night = kind === "sleep";
  return `<svg aria-hidden="true" viewBox="0 0 1280 800" preserveAspectRatio="xMidYMid slice">
    <defs>
      <radialGradient id="rest-fire"><stop stop-color="#ffae49" stop-opacity=".78"/><stop offset="1" stop-color="#fa4912" stop-opacity="0"/></radialGradient>
      <radialGradient id="rest-moon"><stop stop-color="#fff5ce" stop-opacity=".6"/><stop offset="1" stop-color="#cee6ff" stop-opacity="0"/></radialGradient>
      <linearGradient id="rest-sky" x2="0" y2="1"><stop stop-color="#091837"/><stop offset="1" stop-color="#6b88bf"/></linearGradient>
      <linearGradient id="rest-day" x2="0" y2="1"><stop stop-color="#568bd1"/><stop offset=".58" stop-color="#b5dafa"/><stop offset="1" stop-color="#fff0bd"/></linearGradient>
    </defs>
    ${cabin(night)}${night ? dormitory() : hearth()}
    <g class="rest-blanket">
      ${path("M0 644L285 565L448 609L536 558L603 574L654 610L716 567L812 579L880 616L1000 568L1280 630V840H0Z",night?"#27475b":"#87402b")}
      ${path("M0 644L285 565L448 609L536 558L458 712L307 611L92 720ZM536 558L603 574L654 610L557 585ZM716 567L812 579L880 616L741 588Z","#ffda9d55")}
      ${path("M448 609L332 808H43ZM604 575L654 610L716 567L651 776ZM812 579L1060 820H941Z","#0f122457")}
      ${repeat(22,i=>path(`M${i*61-28} 696l30-24 30 24-30 24Z`,"#fbd99d66"))}
    </g>
  </svg>`;
}

export function mountRest(resume, dismiss, wake) {
  const panel = document.createElement("dialog");
  panel.id = "hut-rest";
  panel.setAttribute("aria-labelledby", "rest-title");
  panel.innerHTML = `
    <div class="rest-scene"></div>
    <header><small></small><h2 id="rest-title"></h2></header>
    <footer>
      <div class="rest-alarm"></div>
      <time role="timer" aria-label="Temps réel restant"></time>
      <progress aria-label="Repos écoulé"></progress>
      <p>Le repos continue même si tu fermes le jeu.</p>
      <button hidden>Reprendre</button>
      <button>Voir le refuge</button>
      <button data-av="wake">Se réveiller</button>
    </footer>`;
  document.body.append(panel);
  const scene = panel.querySelector(".rest-scene");
  const progress = panel.querySelector("progress");
  const timer = panel.querySelector("time");
  const alarm = panel.querySelector(".rest-alarm");
  const [play, back, rise] = panel.querySelectorAll("button");
  rise.onclick = wake;
  let active, daylight;
  function hide() {
    panel.close();
    scene.replaceChildren();
    daylight = null;
  }
  back.onclick = () => { hide(); dismiss?.(); };
  play.onclick = resume;
  panel.oncancel = back.onclick;
  panel.onkeydown = event => event.stopPropagation();

  return (s, film = false) => {
    const j = s?.journal;
    const kind = j?.rest?.kind;
    if (j?.incident || !canWake(j?.rest)) {
      if (active) hide();
      active = null;
      return;
    }
    // Dismissing the view leaves the current rest running.
    if (active !== kind) {
      active = kind;
      scene.innerHTML = restScene(kind);
      daylight = scene.querySelector(".rest-daylight");
      panel.querySelector("small").textContent = j.at;
      panel.querySelector("h2").textContent = kind === "sleep" ? "Sommeil au dortoir" : "Sieste au coin du feu";
      progress.max = j.restDuration ?? j.rest.remaining;
      panel.showModal();
    }
    if (!panel.open) return;
    panel.toggleAttribute("data-film", film);
    const remaining = Math.max(0, j.rest.remaining);
    const hour = Number.isFinite(s.scene) ? "Réveil prévu à " + massifHour(s.scene, remaining) + " · " : "";
    setText(alarm, hour + "Temps réel restant");
    setText(timer, clock(Math.ceil(remaining)));
    play.hidden = !s.paused;
    panel.toggleAttribute("data-paused", !!s.paused);
    progress.value = progress.max - remaining;
    // The fallback window follows the same ambient light as the 3D room.
    if (daylight) daylight.style.opacity = Math.max(0, 2 * (j.light ?? 0) - 1);
  };
}
