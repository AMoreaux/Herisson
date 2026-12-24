// The return is already saved. Closing the film simply reveals the trip report.
export function showReturnFlight(report, destination) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const film = document.createElement("dialog");
  film.className = "av-flight";
  film.setAttribute("aria-labelledby", "av-flight-title");
  film.innerHTML = `
    <div>Retour en hélicoptère</div>
    <strong id="av-flight-title"></strong>
    <svg viewBox="0 0 600 340" aria-hidden="true">
      <defs>
        <linearGradient id="av-dawn" x2="0" y2="1">
          <stop stop-color="#557899"/><stop offset=".64" stop-color="#ffce9e"/>
        </linearGradient>
      </defs>
      <rect width="600" height="340" fill="url(#av-dawn)"/>
      <circle cx="430" cy="111" r="44" fill="#fff1cd"/>
      <path fill="#82899f" d="M0 128 70 86 132 131 231 43 309 124 334 113 446 201 559 87 600 117V340H0Z"/>
      <path fill="#ffead5" d="M164 103 231 43 294 108 245 81 250 98 215 79Z M503 144 559 87 600 117 557 105Z"/>
      <path fill="#435e76" d="M0 112 116 188 167 147 327 247 395 203 455 221 600 133V340H0Z"/>
      <path fill="#dbe7ec" d="M0 176Q80 193 166 271L294 302Q358 244 600 233V340H0Z"/>
      <path fill="#8caabc" d="M0 186 166 271 294 302 385 269 252 340H0Z"/>
      <g transform="translate(476 198)">
        <path fill="#723e31" d="M0 14 23 -6H86L101 14V47H0Z"/>
        <path fill="#412e30" d="M23 -6 44 14V47H101V14L86 -6Z"/>
        <path fill="#fff5e3" d="M-7 14 21 -12H87L109 14H44L21 -4 0 14Z"/>
        <path fill="#ffbd57" d="M14 47V24H28V47 M54 23H66V35H54Z M78 23H90V35H78Z"/>
      </g>
      <ellipse cx="409" cy="253" rx="45" ry="5" fill="#435e76" opacity=".42"/>
      <g class="av-heli">
        <path fill="none" stroke="#132f40" stroke-width="4" d="M-10 14V28M22 14V28M-25 28H36L43 24M4 -16V-29"/>
        <path fill="#e74427" d="M-25 -8 -76 -17 -84 -32H-94L-88 -10 -27 4Q-24 20 -7 20H32Q55 18 42 -1Q31 -19 13 -19H-10Q-21 -19 -25 -8"/>
        <path fill="#15374a" d="M14 -15Q32 -15 41 3H14Z M-4 -14H9V3H-4Z"/>
        <path fill="white" d="M-19 -6H-15V-10H-11V-6H-7V-2H-11V2H-15V-2H-19Z M-55 -14 -49 -13 -50 1 -56 0Z"/>
        <path stroke="#142f43" stroke-width="4" stroke-linecap="round" d="M-67 -29H75" class="av-rotor"/>
        <path stroke="#142f43" stroke-width="3" d="M-98 -15H-74M-86 -27V-3" class="av-tail"/>
      </g>
      <path fill="#1b3746" d="M0 261 157 322 300 340H0Z M360 340 600 271V340Z"/>
    </svg>
    <button type="button" autofocus>Passer</button>`;
  film.querySelector("strong").textContent = destination;
  document.body.append(film);
  const finish = () => film.close();
  const timer = setTimeout(finish, 10000);
  const onReportClose = () => { if (!report.open) finish(); };
  report.addEventListener("close", onReportClose);
  film.querySelector("button").onclick = finish;
  film.onclose = () => {
    clearTimeout(timer);
    report.removeEventListener("close", onReportClose);
    film.remove();
  };
  film.showModal();
}
