//! Private, versioned local resume for a single planned outing. The race
//! worker deliberately omits the terrain, weather and solo-only state from
//! Sortie. Keep that contract intact and add those fields only here.
use base64::{engine::general_purpose::STANDARD, Engine as _};
use miniz_oxide::{deflate::compress_to_vec_zlib, inflate::decompress_to_vec_zlib_with_limit};
use pyren3d_terrain::{
    physio::{
        downhill::Downhill, materiel::GearRun, params::Params, profile::Draft, session::Crumb,
    },
    race_events::solo::Solo,
    ravitaillement::arret::RefugeStop,
    sortie::{
        route::RouteProfile,
        sim::{Phase, RefugeRun, Setup, Sortie, Station},
        vitals::Readings,
    },
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const VERSION: u32 = 1;
const MAX_DATA: usize = 32 * 1024 * 1024;
const MAX_RAW: usize = 160 * 1024 * 1024;

#[derive(Serialize, Deserialize)]
pub(crate) struct Session {
    pub account: String,
    pub run_id: String,
    pub name: String,
    pub key: String,
    pub estimate_s: Option<f64>,
    pub retry: Option<Value>,
    pub wildlife: [u32; 7],
    pub heading: f64,
}

// Borrow the second-by-second recording and metre profile when saving. A
// second in-memory clone can otherwise be very costly on multi-day routes.
pub(crate) fn save(info: &Session, run: &Sortie, readings: &Readings) -> Option<Value> {
    let profile = run.rt.profile.as_ref()?;
    let route = run.route.as_ref()?;
    if !resumable(run) {
        return None;
    }
    let bytes = serde_json::to_vec(&(
        VERSION,
        info,
        readings,
        run,
        &run.setup,
        route,
        &run.station,
        &run.solo,
        &run.refuges,
        &run.rt.refuge,
        &run.rt.session.crumbs,
        profile.downhill,
        profile.initial_fatigue,
    ))
    .ok()?;
    if bytes.len() > MAX_RAW {
        return None;
    }
    let compressed = compress_to_vec_zlib(&bytes, 1);
    if compressed.len() > MAX_DATA / 4 * 3 {
        return None;
    }
    Some(json!({
        "version":VERSION, "runId":info.run_id, "name":info.name,
        "seconds":run.clock_s, "distance":run.rt.session.distance_m,
        "total":route.total_m(), "paused":run.phase == Phase::Paused,
        "data":STANDARD.encode(compressed)
    }))
}

pub(crate) fn resumable(run: &Sortie) -> bool {
    matches!(run.phase, Phase::Running | Phase::Paused)
        && !run.arrived
        && !run.setup.ghost
        && run.rt.resilience.retired.is_none()
        && run.route.is_some()
}

type Payload = (
    u32,
    Session,
    Readings,
    Sortie,
    Setup,
    RouteProfile,
    Option<Station>,
    Option<Box<Solo>>,
    RefugeRun,
    Option<RefugeStop>,
    Vec<Crumb>,
    Downhill,
    u8,
);

pub(crate) fn restore(saved: &Value, account: &str) -> Option<(Session, Sortie, Readings)> {
    let data = saved.get("data")?.as_str()?;
    if saved["version"] != VERSION || data.len() > MAX_DATA {
        return None;
    }
    let compressed = STANDARD.decode(data).ok()?;
    let bytes = decompress_to_vec_zlib_with_limit(&compressed, MAX_RAW).ok()?;
    let (
        version,
        info,
        readings,
        mut run,
        setup,
        route,
        station,
        solo,
        refuges,
        refuge,
        crumbs,
        downhill,
        initial_fatigue,
    ): Payload = serde_json::from_slice(&bytes).ok()?;
    if version != VERSION
        || account.is_empty()
        || info.account != account
        || info.run_id.len() != 36
        || saved["runId"] != info.run_id
        || saved["name"] != info.name
        || saved["seconds"] != run.clock_s
        || saved["paused"] != (run.phase == Phase::Paused)
        || saved["distance"].as_f64()? != run.rt.session.distance_m
        || saved["total"].as_f64()? != route.total_m()
        || info.key.is_empty()
        || initial_fatigue > 100
    {
        return None;
    }
    run.setup = setup;
    run.route = Some(route);
    run.station = station;
    run.solo = solo;
    run.refuges = refuges;
    run.rt.refuge = refuge;
    run.rt.session.crumbs = crumbs;
    let profile = run.rt.profile.as_mut()?;
    profile.downhill = downhill;
    profile.initial_fatigue = initial_fatigue;
    Draft::from_profile(profile).validate(true).ok()?;
    if !valid(&run) {
        return None;
    }
    let gear = run.rt.gear.as_mut()?;
    gear.properties = GearRun::new(gear.sac.clone()).properties;
    gear.equip.usages = gear.sac.usages();

    // Never charge time away. A pending decision is preserved by pause().
    run.pause();
    Some((info, run, readings))
}

fn valid(run: &Sortie) -> bool {
    let Some(route) = &run.route else {
        return false;
    };
    let elapsed = f64::from(run.clock_s);
    let rt = &run.rt;
    let sites = run.refuges.sites.len();
    resumable(run)
        && run.origin.is_some()
        && run.clock_s < 1_000_000
        && run.samples.len() == run.clock_s as usize
        && run.mult_index < Params::v1().sortie.multiplicateurs.len()
        && run.events.iter().all(|e| e.t_s <= run.clock_s)
        && rt.paused == (run.phase == Phase::Paused)
        && rt.state.elapsed_s == elapsed
        && rt.session.total_s == elapsed
        && (0. ..=elapsed).contains(&rt.session.moving_s)
        && rt.session.distance_m >= 0.
        && rt.control.intensity.is_none_or(|i| i <= 100)
        && (1..=5).contains(&rt.control.target)
        && rt
            .fuel
            .stock
            .iter()
            .all(|i| i.left <= i.packed && i.masse_g >= 0.)
        && rt.hydration.as_ref().is_some_and(|h| {
            h.stock.iter().all(|c| {
                c.contenance_l > 0. && c.units.iter().all(|v| (0. ..=c.contenance_l).contains(v))
            })
        })
        && rt
            .thermal
            .as_ref()
            .is_some_and(|t| t.layers.iter().all(|l| l.masse_g >= 0.))
        && run.refuges.taken.len() == run.refuges.articles.len()
        && run.refuges.near.current.is_none_or(|s| s < sites)
        && rt.refuge.as_ref().is_none_or(|s| s.site < sites)
        && route.refuges.iter().all(|p| p.site < sites)
        && route.pts.len() >= 2
        && route.pts.windows(2).all(|p| p[0].d < p[1].d)
        && route.vertices.windows(2).all(|v| v[0][2] < v[1][2])
        && (0. ..=route.total_m()).contains(&run.cursor_d)
        && run
            .setup
            .weather
            .series()
            .is_none_or(|s| !s.cells.is_empty() && s.cells.iter().all(|cell| !cell.rows.is_empty()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::{
        catalogue::bundled,
        physio::{profile::Profile, sac::Sac},
        race_events::solo::Settings,
        sortie::{
            route::RouteInput,
            sim::{realiste_for_with, Motion, SimWeather},
        },
        weather::{series::WeatherSeries, ScenarioId},
    };

    fn example() -> (Session, Sortie, Readings) {
        let session = Session {
            account: "account-a".into(),
            run_id: "c27bbb2e-7dc0-47d7-8337-0bc248149314".into(),
            name: "Tour".into(),
            key: "route:68+".into(),
            estimate_s: Some(800.),
            retry: Some(json!({"start":"parking","key":"route:68+"})),
            wildlife: [1, 0, 0, 0, 0, 0, 0],
            heading: 90.,
        };
        let mut profile =
            Profile::from_local_json(r#"{"mass_kg":70,"vo2max":50,"hr_max":185,"hr_rest":55}"#)
                .unwrap();
        profile.initial_fatigue = 17;
        profile.downhill = Downhill::from_days(&[[10, 1000, 700]], 0).unwrap();
        let cat = bundled();
        let rev = &cat.revision;
        let bag = Sac {
            articles: vec![cat.offered(false).find_map(|e| e.to_article(rev)).unwrap()],
            contenants: vec![cat
                .offered(false)
                .find_map(|e| e.to_contenant(rev))
                .unwrap()],
            vetements: vec![cat.offered(false).find_map(|e| e.to_couche(rev)).unwrap()],
            ..Default::default()
        };
        let mut rt = realiste_for_with(&profile, &bag, &Default::default());
        rt.control.set_intensity(64);
        let route = RouteProfile::build(
            &Params::v1().sortie,
            &RouteInput {
                name: Some(session.name.clone()),
                parts: &[vec![[0., 0.], [1200., 0.]]],
                ground: &|x, _| Some(2000. + 0.1 * x),
                tech: &|_, _, _| (None, Default::default()),
                water: &[],
                potable: &[],
                water_radius_m: 15.,
                is_loop: false,
            },
        );
        let start = 1_755_655_200;
        let setup = Setup {
            start_unix_s: start as f64 + 36_000.,
            weather: SimWeather::Series(WeatherSeries::scenario(ScenarioId::Chaud, start).into()),
            ..Default::default()
        };
        let mut run = Sortie::new(rt, Some(route), setup);
        run.enable_solo(
            Settings::try_from(json!({"mode":"realiste"})).unwrap(),
            17,
            [42., 0.],
        )
        .unwrap();
        run.start(true, [0., 0., 2000.]);
        run.plan_sections(vec![(160, 58)]);
        run.plan_station("refill").unwrap();
        run.eat_by_hand(0).unwrap();
        run.drink_sip().unwrap();
        let mut readings = Readings::default();
        for _ in 0..45 {
            readings.record(&run);
            run.step(Motion::Route);
        }
        assert_eq!(run.clock_s, 45);
        (session, run, readings)
    }

    #[test]
    fn loaded_run_resumes_the_same_simulation_and_recording() {
        let (info, mut live, readings) = example();
        let saved = save(&info, &live, &readings).unwrap();
        let (restored, mut loaded, history) = restore(&saved, &info.account).unwrap();
        assert_eq!(restored.run_id, info.run_id);
        assert_eq!(restored.retry, info.retry);
        assert_eq!(loaded.phase, Phase::Paused);
        assert_eq!(loaded.clock_s, live.clock_s);
        assert_eq!(loaded.rt.profile, live.rt.profile);
        assert_eq!(loaded.route, live.route);
        assert_eq!(loaded.setup, live.setup);
        assert_eq!(history.snapshot(&loaded), readings.snapshot(&live));
        assert!(loaded.station.as_ref().unwrap().refill);
        live.pause();
        live.resume(false);
        loaded.resume(false);
        for _ in 0..180 {
            assert_eq!(loaded.step(Motion::Route), live.step(Motion::Route));
        }
        assert_eq!(loaded.rt.session.crumbs, live.rt.session.crumbs);
        assert_eq!(loaded.samples, live.samples);
        assert_eq!(loaded.solo_snapshot(false), live.solo_snapshot(false));
        assert_eq!(loaded.solo_metrics(), live.solo_metrics());
        assert_eq!(
            serde_json::to_vec(&loaded).unwrap(),
            serde_json::to_vec(&live).unwrap()
        );
    }

    #[test]
    fn rejects_damaged_stale_or_mismatched_copies() {
        let (info, mut run, readings) = example();
        run.pause();
        let mut saved = save(&info, &run, &readings).unwrap();
        assert_eq!(
            restore(&saved, &info.account).unwrap().1.events.len(),
            run.events.len()
        );
        assert!(restore(&saved, "someone-else").is_none());
        for (field, invalid) in [
            ("version", json!(0)),
            ("runId", json!("different")),
            ("seconds", json!(4)),
            ("data", json!("abc")),
            ("data", json!("eJwDAAAAAAE=")),
        ] {
            let previous = saved[field].take();
            saved[field] = invalid;
            assert!(restore(&saved, &info.account).is_none());
            saved[field] = previous;
        }
        run.samples.clear();
        let broken = save(&info, &run, &readings).unwrap();
        assert!(restore(&broken, &info.account).is_none());
        run.end();
        assert!(save(&info, &run, &readings).is_none());
    }
}
