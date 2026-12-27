const rad = Math.PI / 180;
const signed = degrees => (degrees + 540) % 360 - 180;

// In the wing's frame the nose points up. Flight::glide subtracts the
// wind-from vector from airspeed. During the run the feet follow the nose.
function drift({ headingDeg, airspeedMps, flow, phase }) {
  if (phase !== "flying") return 0;
  const from = (flow.windDirDeg - headingDeg) * rad;
  return Math.atan2(-flow.windMps * Math.sin(from),
    airspeedMps - flow.windMps * Math.cos(from)) / rad;
}

function meadow({ position: [x, y], headingDeg }, target) {
  const east = target.x - x, north = target.y - y;
  return {
    distance: Math.hypot(east, north),
    bearing: signed(Math.atan2(east, north) / rad - headingDeg),
  };
}

export function approach(flight, target) {
  if (flight.phase === "inflating") return "Gonflage de la voile";
  if (flight.phase === "running") return "Course d’élan";
  if (flight.reserve || flight.stalled || Math.abs(flight.collapse) > .01 || flight.stallRisk >= .5) return "";
  // At liftoff the ground is also close, but falling away under the pilot.
  if (flight.distanceM < 35) return "Laisse la voile prendre de la vitesse";
  if (flight.clearanceM <= 1.5 && flight.sinkMps > 0) return "Freine pour l’arrondi";
  if (flight.clearanceM < 8) return "Sol proche · Garde la voile à plat";
  if (!target) return "";
  const { distance, bearing } = meadow(flight, target);
  if (distance < 30) return "Au-dessus du pré";
  if (flight.groundspeedMps <= .1) return "Vitesse sol nulle";
  const delta = signed(bearing - drift(flight));
  if (Math.abs(delta) < 5) return "Route alignée sur le pré";
  if (Math.abs(delta) > 160) return "Pré derrière toi";
  return "Pré à " + Math.round(Math.abs(delta)) + "° " + (delta < 0 ? "à gauche" : "à droite");
}

const heading = degrees => (Math.round(degrees) + 360) % 360 + "°";

function range(m) {
  return m >= 1000 ? (m / 1000).toFixed(1).replace(".", ",") + " km" : Math.round(m) + " m";
}

export function mountNavigation(root) {
  const ticks = Array.from({ length: 72 }, (_, i) =>
    `<path transform="rotate(${i * 5})" d="M0 -61v${i % 6 ? 3 : 7}" stroke-width="${i % 6 ? 1 : 2}"/>`);
  root.innerHTML = `<svg role="img" aria-label="Boussole" viewBox="-74 -66 148 148"
      style="display:block;width:100%;height:100%;stroke:none;fill:white" text-anchor="middle" font-weight="700">
    <circle r="64" fill="#091e30" fill-opacity=".85" stroke="#bfd6e2" stroke-opacity=".5"/>
    <g data-rose stroke="#cbdeea" opacity=".8">${ticks.join("")}</g>
    <g data-cardinals font-size="13" fill="#d2e0eb">
      <text fill="#ff9486">N</text><text>E</text><text>S</text><text>O</text>
    </g>
    <polyline data-trace fill="none" stroke="#a2c6df" stroke-width="2.3" opacity=".7"/>
    <path data-meadow fill="#ffbd66" d="M0 -39 7 -28 0 -31 -7 -28Z"/>
    <g data-track stroke="white" stroke-width="1.8">
      <path d="M0 -11V-21"/><circle cy="-23" r="2.4"/>
    </g>
    <path d="M0 -10 8 8 0 5 -8 8Z" stroke="#091e30" stroke-width="1.5"/>
    <g data-range>
      <rect x="-33" y="60" width="66" height="21" rx="10.5" fill="#091e30" stroke="#ffbd66" stroke-opacity=".55"/>
      <text y="76" fill="#ffbd66" font-size="14"></text>
    </g>
    <path data-wind-from fill="#83e9ff" stroke="#091e30" stroke-width="1.5" d="M-7 -60 0 -53 7 -60H2.5V-63H-2.5V-60Z"/>
  </svg>`;
  const find = selector => root.querySelector(selector);
  const svg = find("svg"), rose = find("[data-rose]"), wind = find("[data-wind-from]");
  const labels = root.querySelectorAll("[data-cardinals] text");
  const marker = find("[data-meadow]"), track = find("[data-track]"), line = find("[data-trace]");
  const readout = find("[data-range]"), distance = find("[data-range] text");
  const rotate = (node, degrees) => node.setAttribute("transform", "rotate(" + degrees + ")");
  const trace = [];
  function reset() {
    trace.length = 0;
    line.removeAttribute("points");
    svg.style.visibility = "hidden";
  }
  reset();

  function update(flight, target) {
    const { headingDeg, position: [x, y], flow } = flight;
    const course = drift(flight);
    svg.style.visibility = "visible";
    rotate(rose, -headingDeg);
    labels.forEach((label, i) => {
      const angle = (90 * i - headingDeg) * rad;
      label.setAttribute("x", 46 * Math.sin(angle));
      label.setAttribute("y", 4 - 46 * Math.cos(angle));
    });
    wind.style.display = flow.windMps < .1 ? "none" : "";
    rotate(wind, flow.windDirDeg - headingDeg);
    track.style.display = flight.groundspeedMps > .1 ? "" : "none";
    rotate(track, course);

    // Keep the last turn at two metres per unit, even on a long glide.
    const last = trace.at(-1);
    if (!last || Math.hypot(last[0] - x, last[1] - y) >= 4) {
      trace.push([x, y]);
      if (trace.length > 50) trace.shift();
    }
    const points = ["0,0"];
    for (let i = trace.length - 1; i >= 0; --i) {
      const dx = (trace[i][0] - x) / 2, dy = (y - trace[i][1]) / 2;
      if (Math.hypot(dx, dy) > 36) break;
      points.push(dx + "," + dy);
    }
    line.setAttribute("points", points.join(" "));
    rotate(line, -headingDeg);

    let caption = "Cap " + heading(headingDeg);
    if (flight.groundspeedMps > .1) caption += ", route " + heading(headingDeg + course);
    if (flow.windMps >= .1) caption += ", vent du " + heading(flow.windDirDeg);
    marker.style.display = readout.style.display = target ? "" : "none";
    if (target) {
      const goal = meadow(flight, target);
      rotate(marker, goal.bearing);
      if (goal.distance < 1) marker.style.display = "none";
      const text = range(goal.distance);
      if (text !== distance.textContent) distance.textContent = text;
      caption += ", " + target.name + " à " + text;
      if (goal.distance >= 1) caption += " au " + heading(headingDeg + goal.bearing);
    }
    svg.setAttribute("aria-label", caption);
  }
  return { update, reset };
}
