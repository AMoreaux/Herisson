//! Side-by-side comparison with an unsaved watch export. No file data is
//! copied to a profile, stored report or rendered as markup.
use super::{
    sim::Sortie,
    text::{hms, km},
};
use crate::{
    physio::{
        compare::{comparison, match_track, RefTrack, Split},
        session::Crumb,
    },
    LocalProjection,
};

const TIMING: &str = "Le GPX doit contenir des heures croissantes sur toute la trace.";
const MISMATCH: &str =
    "Parcours trop différents. Vérifiez le départ, l’arrivée et le sens de la trace.";

pub fn report(
    sortie: &Sortie,
    projection: &LocalProjection,
    text: &str,
) -> Result<String, &'static str> {
    let samples = &sortie.samples;
    let mut run = Vec::new();
    let points = sortie.origin.iter().chain(samples);
    let count = samples.len() + usize::from(sortie.origin.is_some());
    for (i, s) in points.enumerate() {
        if run.last().is_none_or(|c: &Crumb| s.d - c.d >= 10.) || i + 1 == count {
            run.push(Crumb {
                x: s.x,
                y: s.y,
                h: s.h,
                d: s.d,
                t: i as f64,
            });
        }
    }
    let mean = samples.iter().map(|s| s.hr).sum::<f64>() / samples.len().max(1) as f64;
    validate(&run, mean, projection, text)
}

fn validate(
    run: &[Crumb],
    mean: f64,
    projection: &LocalProjection,
    text: &str,
) -> Result<String, &'static str> {
    let mut hr = Vec::new();
    let (file, marks) = crate::gpx::parse(text, true, Some(&mut hr))
        .map_err(|_| "GPX illisible ou trop volumineux.")?;
    if marks.iter().any(|m| m.any()) {
        return Err("Choisissez une activité enregistrée. Ce fichier est un fantôme.");
    }
    if file.tracks.len() != 1
        || file.tracks[0].from_route
        || file.tracks[0].segments.len() != 1
        || file.skipped_points > 0
    {
        return Err("Choisissez une activité GPX avec une seule trace continue, sans rupture GPS.");
    }
    let mut points: Vec<[f64; 3]> = Vec::new();
    let mut times = Vec::new();
    for p in &file.tracks[0].segments[0] {
        let t = p.time_s.ok_or(TIMING)?;
        let (x, y) = projection.to_local(p.lon, p.lat);
        if let (Some(a), Some(&prev)) = (points.last(), times.last()) {
            let dt = t - prev;
            if dt <= 0. {
                return Err(TIMING);
            }
            let distance = (x - a[0]).hypot(y - a[1]);
            if distance > 250. || distance > 15. * dt + 12. {
                return Err("Rupture GPS détectée. Vérifiez l’enregistrement de cette activité.");
            }
        }
        points.push([x, y, p.ele.unwrap_or_default()]);
        times.push(t);
    }
    let reference = RefTrack::from_points(&points, Some(&times));
    let m = match_track(run, &reference)
        .filter(|m| !m.reversed)
        .ok_or(MISMATCH)?;
    let c = comparison(run, &reference, &m);
    let elapsed = c.track_time_s.filter(|&s| s > 0.).ok_or(TIMING)?;
    if !(0.9..=1.1).contains(&(c.run_m / c.track_m)) || c.run_time_s <= 0. {
        return Err(MISMATCH);
    }
    let total = Split {
        metres: c.run_m,
        simulated_s: c.run_time_s,
        recorded_s: elapsed,
    };
    let mut html=String::from("<table><thead><tr><th>Section</th><th>Simulé</th><th>GPX</th><th>Écart</th></tr></thead><tbody>");
    for (label, g) in ["Ensemble", "Montée", "Vallonné", "Descente"]
        .into_iter()
        .zip(std::iter::once(total).chain(c.splits))
    {
        if let Some(bias) = g.bias_label() {
            html.push_str(&format!(
                "<tr><th>{label} · {}</th><td>{}</td><td>{}</td><td>{bias}</td></tr>",
                km(g.metres),
                hms(g.simulated_s.round() as u32),
                hms(g.recorded_s.round() as u32)
            ));
        }
    }
    html.push_str("</tbody></table>");
    let first = reference.time_at(m.start_d).ok_or(TIMING)? + times[0];
    if let Some(recorded) = mean_hr(&times, &hr, first, first + elapsed) {
        let gap = (mean - recorded).round() as i32;
        let delta = if gap == 0 {
            "0".to_string()
        } else {
            format!("{gap:+}")
        };
        html.push_str(&format!("<p>FC moyenne · {mean:.0} bpm simulés · {recorded:.0} bpm enregistrés · {delta} bpm d’écart</p>"));
    } else {
        html.push_str("<p>FC absente ou trop peu renseignée pour la comparaison.</p>");
    }
    html.push_str(&format!("<p>Tracé commun à {:.0} %. Temps entre le premier et le dernier point, arrêts compris. Un écart positif indique une simulation plus lente. Détail sur les sections alignées d’au moins 100 m, avec des seuils de pente de ±5 %.</p>",m.coverage*100.));
    Ok(html)
}

// Weight by recorded duration. Do not extrapolate across a watch dropout.
fn mean_hr(times: &[f64], hr: &[Option<f64>], start: f64, end: f64) -> Option<f64> {
    let (mut sum, mut seconds) = (0., 0.);
    for (t, pair) in times.windows(2).zip(hr.windows(2)) {
        if let [Some(a), Some(b)] = pair {
            let dt = t[1] - t[0];
            let left = start.max(t[0]);
            let right = end.min(t[1]);
            if dt > 0. && dt <= 15. && right > left {
                let fraction = ((left + right) * 0.5 - t[0]) / dt;
                sum += (a + (b - a) * fraction) * (right - left);
                seconds += right - left;
            }
        }
    }
    if seconds > 0. && seconds >= 0.8 * (end - start) {
        Some(sum / seconds)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_comparison_respects_alignment_timing_and_sensor_gaps() {
        let projection = LocalProjection::local_equirectangular(0.65, 42.7);
        let mut file = String::from(r#"<gpx xmlns:gpxtpx="urn:example"><trk><trkseg>"#);
        let mut run = vec![];
        for i in 0..=40 {
            let x = i as f64 * 10.;
            let (lon, lat) = projection.to_wgs84(x, 0.);
            let s = i * 5;
            file.push_str(&format!(r#"<trkpt lat="{lat}" lon="{lon}"><time>2026-01-05T10:{:02}:{:02}Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>150</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>"#,s/60,s%60));
            run.push(Crumb {
                x,
                y: 0.,
                h: x / 10.,
                d: x,
                t: x / 2.5,
            });
        }
        file.push_str("</trkseg></trk></gpx>");
        let check = |data: &str| validate(&run, 155., &projection, data);
        let html = check(&file).unwrap();
        assert!(html.contains("Montée") && html.contains("-20,0 %") && html.contains("+5 bpm"));
        assert!(check(&file.replace("gpxtpx:hr", "gpxtpx:other"))
            .unwrap()
            .contains("FC absente"));
        assert!(check(&file.replace("<trk>", "<trk><type>virtual_trail</type>")).is_err());
        assert_eq!(check(&file.replace("10:00:05", "10:00:00")), Err(TIMING));
        assert!(check(&file.replace("42.7", "46.7")).is_err());
        assert_eq!(mean_hr(&[0., 5., 45.], &[Some(144.); 3], 0., 45.), None);
    }
}
