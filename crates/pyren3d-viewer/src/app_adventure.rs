//! Local Aventure session. Keep the Course profile, pack, run and replay
//! independent. Movement still goes through the manual Sortie substeps.
use super::{
    now_s, ui, App, CameraMode, FreeRunner, FreeStats, ManualInput, Motion, Params, Physio, RunKeys,
};
use pyren3d_terrain::aventure::{self, Checkpoint};
use pyren3d_terrain::sortie::clock::Accumulator;
use pyren3d_terrain::sortie::sim::SimWeather;
use pyren3d_terrain::weather::{Choice, Source};
use serde::{Deserialize, Serialize};
use std::cell::RefCell;
use std::rc::Rc;
use wasm_bindgen::{closure::Closure, JsCast};

const STORAGE: &str = "pyren3d.aventure.v1";
const INVALID: &str = "Sauvegarde Aventure illisible. La copie locale est conservée.";
const UNAVAILABLE: &str =
    "Stockage local indisponible. Autorise le stockage pour jouer en Aventure.";
const SAVE_DELAY: f64 = 15.;

pub(in crate::app) struct Adventure {
    pub(in crate::app) physio: Physio,
    pub(in crate::app) paused: bool,
    acc: Accumulator,
    until_save: f64,
    key: String,
    previous: Option<String>,
    previous_weather: Choice,
    previous_snap: bool,
}

#[derive(Serialize, Deserialize)]
struct LocalSave {
    simulation: Checkpoint,
    runner: FreeRunner,
    stats: FreeStats,
    pending_m: f64,
    boost: bool,
    gps: Option<(Vec<[f64; 2]>, String)>,
    snap: bool,
}

fn storage() -> Result<web_sys::Storage, &'static str> {
    web_sys::window()
        .and_then(|w| w.local_storage().ok().flatten())
        .ok_or(UNAVAILABLE)
}

pub(in crate::app) fn listen(state: &Rc<RefCell<App>>) {
    let Some(window) = web_sys::window() else {
        return;
    };
    let app = Rc::clone(state);
    let save = Closure::<dyn FnMut()>::new(move || {
        if let Ok(mut app) = app.try_borrow_mut() {
            if let Some(a) = app.trail.adventure.as_mut() {
                a.paused = true;
                app.keys.clear();
                app.save_adventure();
            }
        }
    });
    let _ = window.add_event_listener_with_callback("pagehide", save.as_ref().unchecked_ref());
    if let Some(document) = window.document() {
        let _ = document
            .add_event_listener_with_callback("visibilitychange", save.as_ref().unchecked_ref());
    }
    save.forget();
}

impl App {
    // Use the same current reading as the renderer, never a forecast advanced
    // by the accelerated exercise clock or the previous activity's scenario.
    fn adventure_weather(&self) -> SimWeather {
        match self
            .weather
            .resolved
            .filter(|r| !matches!(r.source, Source::Scenario(_)))
        {
            Some(r) => SimWeather::Fixed {
                values: r.values,
                source: r.source,
            },
            None => SimWeather::None,
        }
    }

    fn adventure_start(&self, now: f64, weather: SimWeather) -> (super::Sortie, FreeRunner) {
        // OSM parking way/1530149422, distinct from the nearby cabin.
        let projection = self.layout.projection;
        let (x, y) = projection.to_local(0.64547, 42.6805);
        let (u, v) = projection.to_local(
            super::super::DEFAULT_FACING_LON,
            super::super::DEFAULT_FACING_LAT,
        );
        let runner = FreeRunner::new(x, y, (u - x).atan2(v - y).to_degrees());
        (
            aventure::start([x, y, self.trail_ground(x, y)], now, weather),
            runner,
        )
    }

    pub(in crate::app) fn join_adventure(&mut self) -> Result<(), &'static str> {
        if self.trail.adventure.is_some() {
            return Ok(());
        }
        let key = crate::store::account_key(STORAGE);
        let previous = storage()?.get_item(&key).map_err(|_| UNAVAILABLE)?;
        let saved = previous
            .as_deref()
            .map(serde_json::from_str::<LocalSave>)
            .transpose()
            .map_err(|_| INVALID)?;
        let now = js_sys::Date::now() / 1000.;
        let weather = self.adventure_weather();
        let mut acc = Accumulator::default();
        let mut stats = FreeStats::default();
        let mut gps = None;
        let mut pending_m = 0.;
        let mut boost = false;
        let mut snap = true;
        let (run, runner) = if let Some(s) = saved {
            if !self.bounds.contains(s.runner.x, s.runner.y)
                || s.pending_m < 0.
                || s.gps.is_some() != s.runner.target.is_some()
                || s.gps.as_ref().is_some_and(|(path, _)| {
                    path.len() < 2
                        || path.first() != Some(&[s.runner.x, s.runner.y])
                        || path.last() != s.runner.target.as_ref()
                        || path.iter().any(|p| !self.bounds.contains(p[0], p[1]))
                })
            {
                return Err(INVALID);
            }
            acc = s.simulation.accumulator();
            stats = s.stats;
            pending_m = s.pending_m;
            boost = s.boost;
            gps = s.gps;
            snap = s.snap;
            let run = aventure::restore(s.simulation, now, weather).ok_or(INVALID)?;
            (run, s.runner)
        } else {
            self.adventure_start(now, weather)
        };
        if self.mode == CameraMode::Trail {
            self.set_mode(self.trail.previous);
        }
        self.clear_guide();
        self.keys.clear();
        let mut physio = Physio::from_run(0, run);
        physio.pending_m = pending_m;
        physio.boost = boost;
        self.trail.adventure = Some(Adventure {
            physio,
            acc,
            paused: false,
            key,
            previous,
            until_save: SAVE_DELAY,
            previous_weather: self.weather.meteo.choice,
            previous_snap: self.trail.snapper.enabled,
        });
        self.trail.snapper.enabled = snap;
        self.weather.meteo.choice = Choice::Live;
        self.trail.autoplay = false;
        self.trail.enter_at = Some((runner.x, runner.y, runner.heading));
        self.trail.enter_valley = true;
        self.switch_mode(CameraMode::Trail);
        self.trail.free = runner;
        self.trail.stats = stats;
        self.trail_place_free();
        if let Some((line, name)) = gps {
            self.nav_start(line, name);
        }
        self.save_adventure();
        Ok(())
    }

    pub(in crate::app) fn leave_adventure(&mut self, discard: bool) -> Result<(), &'static str> {
        if let Some(a) = self.trail.adventure.as_mut() {
            a.paused = true;
            if !discard {
                self.write_adventure()?;
            }
            self.detach_adventure();
            self.switch_mode(self.trail.previous);
        }
        Ok(())
    }

    pub(super) fn detach_adventure(&mut self) {
        if let Some(a) = self.trail.adventure.take() {
            self.weather.meteo.choice = a.previous_weather;
            self.weather.realiste = None;
            self.trail.snapper.enabled = a.previous_snap;
            self.trail.stats = FreeStats::default();
        }
    }

    pub(super) fn save_adventure(&mut self) {
        if let Err(message) = self.write_adventure() {
            if let Some(a) = self.trail.adventure.as_mut() {
                a.paused = true;
            }
            ui::show_pill(message, 8., true, now_s());
        }
    }

    fn write_adventure(&mut self) -> Result<(), &'static str> {
        let trail = &mut self.trail;
        let Some(a) = trail.adventure.as_mut() else {
            return Ok(());
        };
        let store = storage()?;
        // Never overwrite a newer copy from a different tab.
        if store.get_item(&a.key).map_err(|_| UNAVAILABLE)? != a.previous {
            return Err("Partie modifiée dans un autre onglet. Rouvre Aventure pour reprendre.");
        }
        let snapshot = LocalSave {
            simulation: aventure::save(&a.physio.run, &a.acc),
            runner: trail.free,
            stats: trail.stats.clone(),
            pending_m: a.physio.pending_m,
            boost: a.physio.boost,
            gps: trail
                .walk
                .resume_line(&trail.free)
                .map(|p| (p, self.nav.name.clone())),
            snap: trail.snapper.enabled,
        };
        let value = serde_json::to_string(&snapshot).map_err(|_| INVALID)?;
        store
            .set_item(&a.key, &value)
            .map_err(|_| "Échec de la sauvegarde. Vérifie l’espace disponible.")?;
        a.previous = Some(value);
        a.until_save = SAVE_DELAY;
        Ok(())
    }

    pub(super) fn adventure_frame(&mut self, dt: f64, keys: RunKeys) {
        let weather = self.adventure_weather();
        let a = self.trail.adventure.as_mut().expect("active adventure");
        if a.paused || ui::page_hidden() {
            self.trail.free.speed = 0.;
            self.trail_place_free();
            return;
        }
        let run = &mut a.physio.run;
        aventure::refresh(run, js_sys::Date::now() / 1000., weather);
        run.real_played_s += dt;
        a.until_save -= dt;
        let frame = aventure::frame(&mut a.acc, dt);
        for (elapsed, tick) in frame.manual_intervals() {
            let count = (elapsed / Params::v1().sortie.image_max_s).ceil().max(1.) as u32;
            let interval = elapsed / f64::from(count);
            for _ in 0..count {
                let step = self.trail_free_substep(keys, true, interval);
                self.record_trail_step(step, interval);
            }
            if tick {
                let [x, h, y] = self.trail.feet;
                let a = self.trail.adventure.as_mut().expect("active adventure");
                let p = &mut a.physio;
                let out = p.run.step(Motion::Manual(ManualInput {
                    pos: [x, y, h],
                    moved_m: std::mem::take(&mut p.pending_m),
                    slope: p.slope,
                    difficulty: p.difficulty,
                    surface: p.surface,
                    boost: std::mem::take(&mut p.boost),
                }));
                if p.run.phase == pyren3d_terrain::sortie::sim::Phase::Ended {
                    // There is no shop or rescue economy in the walking prototype.
                    // A retired runner cannot continue earning distance.
                    self.adventure_return();
                    return;
                }
                if let Some(mut f) = out.frame {
                    f.readout.speed_mps = self.trail.speed;
                    p.frame = Some(f);
                }
            }
        }
        if self
            .trail
            .adventure
            .as_ref()
            .is_some_and(|a| a.until_save <= 0.)
        {
            self.save_adventure();
        }
    }

    fn adventure_return(&mut self) {
        let (run, runner) =
            self.adventure_start(js_sys::Date::now() / 1000., self.adventure_weather());
        let Some(a) = self.trail.adventure.as_mut() else {
            return;
        };
        a.physio = Physio::from_run(0, run);
        a.acc.reset();
        a.paused = true;
        self.keys.clear();
        self.trail.reset_runner(runner.x, runner.y, runner.heading);
        self.trail.stats = FreeStats::default();
        self.trail_place_free();
        self.nav_reset();
        self.save_adventure();
        ui::show_pill(
            "Épuisement · Retour à La Besurta. Reprends quand tu es prêt.",
            8.,
            true,
            now_s(),
        );
    }
}
