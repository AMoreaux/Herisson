import { clock, date, head, metres, note, num, row } from "./adventure-ui.js";

const goals = [
  ["landing", "Premier posé", "Atterris en douceur."],
  ["hike", "Marche et vol", "Monte 300 m D+ à pied puis vole 500 m."],
  ["thermal", "Enrouleur", "Gagne 100 m en thermique sur un vol."],
  ["cross", "Traversée du ciel", "Parcours 2 km en un seul vol."],
];
const vertical = n => num(n, 1) + " m/s";
const altitude = n => num(n) + " m";

// Interior fixes are compact whole seconds. A forced touchdown can occur
// within the same second as the previous fix. Keep the actual elapsed time.
function fixTime(report, index) {
  return index === report.track.length - 1 ? report.elapsedS : report.track[index][3];
}

function charts(report) {
  const track = report.track;
  if (track.length < 2) return "";
  const bounds = i => {
    const values = track.map(p => p[i]);
    return [Math.min(...values), Math.max(...values)];
  };
  const [west, east] = bounds(0);
  const [south, north] = bounds(1);
  const [low, high] = bounds(2);
  const scale = Math.min(256 / Math.max(1, east - west), 105 / Math.max(1, north - south));
  const xy = track.map(([x, y]) => [
    150 + (x - (west + east) / 2) * scale,
    70 - (y - (south + north) / 2) * scale,
  ]);
  const last = xy.at(-1);
  const profile = track.map(([, , z], i) => [
    10 + 280 * (report.elapsedS ? fixTime(report, i) / report.elapsedS : i / (track.length - 1)),
    109 - 83 * (z - low) / Math.max(1, high - low),
  ]);
  const points = list => list.map(([x, y]) => x.toFixed(1) + "," + y.toFixed(1)).join(" ");
  return `<div class="av-air-charts">
    <figure><svg viewBox="0 0 300 138" role="img" aria-label="Trace GPS du vol, nord en haut">
      <path d="M75 0v138M150 0v138M225 0v138M0 46h300M0 92h300" stroke="currentColor" opacity=".12"/>
      <path d="M14 9l-5 12 5-3 5 3Z" fill="currentColor"/><text x="10" y="33">N</text>
      <polyline fill="none" stroke="var(--av-blue)" stroke-width="2.4" points="${points(xy)}"/>
      <circle cx="${xy[0][0]}" cy="${xy[0][1]}" r="4" fill="var(--av-blue)"/>
      <circle cx="${last[0]}" cy="${last[1]}" r="5" fill="var(--av-gold)" stroke="#142331" stroke-width="1.5"/>
    </svg><figcaption>Départ ${altitude(track[0][2])} · <b>Posé ${altitude(track.at(-1)[2])}</b></figcaption></figure>
    <figure><svg viewBox="0 0 300 138" role="img" aria-label="Altitude au cours du vol">
      <polygon fill="var(--av-gold)" opacity=".15" points="10,112 ${points(profile)} 290,112"/>
      <polyline fill="none" stroke="var(--av-gold)" stroke-width="2" points="${points(profile)}"/>
      <text x="10" y="16">${altitude(high)}</text><text x="10" y="129">${altitude(low)}</text>
      <text x="290" y="129" text-anchor="end">${clock(Math.round(report.elapsedS))}</text>
    </svg><figcaption>Profil d’altitude</figcaption></figure>
  </div>`;
}

export function flightGpx(report) {
  if (!report.track?.length || report.track.length !== report.gps?.length) return "";
  const fixes = report.track.map(([, , height], i) => {
    const [lon, lat] = report.gps[i];
    return `<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${Number(height)}</ele><time>${new Date((report.startedS + fixTime(report, i)) * 1000).toISOString()}</time></trkpt>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Hérisson" xmlns="http://www.topografix.com/GPX/1/1">
<trk><name>Vol simulé · Hérisson</name><type>Simulation</type><trkseg>${fixes.join("")}</trkseg></trk></gpx>`;
}

function details(report, i, count) {
  const gpx = flightGpx(report);
  const earned = goals.filter(([key]) => report.earned?.includes(key)).map(([, title]) => title);
  const outcome = report.severity >= 0.6 ? "Choc grave" : report.hard ? "Blessure" : "Posé en douceur";
  return `<details name="av-air-report" ${i === 0 ? "open" : ""}>
    <summary>Vol ${num(count - i)} · ${date(report.startedS)} <b>${metres(report.distanceM)} · ${clock(Math.round(report.elapsedS))}</b></summary>
    <small>${outcome}${report.reserve ? " · Secours déployé" : ""} · ${altitude(report.hikeAscentM)} D+ à pied</small>
    ${charts(report)}
    <div class="av-kpis">${head("Altitude max.", altitude(report.maxAltitudeM))}
      ${head("Meilleur thermique", vertical(report.bestThermalMps))}
      ${head("Montée max.", vertical(report.peakClimbMps))}</div>
    ${row("Gain en thermique", altitude(report.thermalGainM))}
    ${report.hard ? row("Vitesse d’impact", vertical(report.impactMps)) : ""}
    ${earned.length ? note("Défis réussis · " + earned.join(" · ")) : ""}
    ${gpx ? `<a href="data:application/gpx+xml;charset=utf-8,${encodeURIComponent(gpx)}" download="herisson-vol-simule-${count - i}.gpx">Télécharger la trace simulée · GPX</a>` : ""}
  </details>`;
}

export function renderFlightLog({ flightLog: log = {}, hikeAscent = 0 }) {
  const badges = log.badges ?? [];
  const climbed = Math.max(0, Math.floor(hikeAscent));
  return `<section class="av-air-log">
    <div class="av-kpis">${head("Vols", num(log.count))}${head("Distance totale", metres(log.totalM || 0))}
      ${head("Plus long vol", metres(log.longestM || 0))}</div>
    ${log.count ? row("Altitude record", altitude(log.highestM)) + row("Meilleur thermique", vertical(log.strongestMps)) : ""}
    <h3>Défis de vol · ${badges.length} / ${goals.length}</h3>
    ${note("Pour valider un défi, pose-toi en douceur sans déployer le secours.")}
    <ul>${goals.map(([id, title, description]) => `<li>
      <b>${title}</b>${badges.includes(id) ? "<strong>✓ Réussi</strong>" : ""}
      <small>${description}</small>
      ${id === "hike" && !badges.includes(id) ? `<progress aria-label="Montée avant le vol" value="${Math.min(300, climbed)}" max="300"></progress>
        <small>${altitude(climbed)} D+ depuis le départ ou le dernier vol</small>` : ""}
    </li>`).join("")}</ul>
    <h3>Derniers vols</h3>
    ${log.recent?.length ? log.recent.map((r, i) => details(r, i, log.count)).join("") +
      note("Les 24 derniers vols sont archivés. Les traces du jeu ne conviennent pas à la navigation réelle.") :
      note("Ton premier vol apparaîtra ici après l’atterrissage. Les distances à pied et en vol sont comptées séparément.")}
  </section>`;
}
