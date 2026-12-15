//! Live values and a time-sliced projection of the remaining route.
use super::*;
use pyren3d_terrain::sortie::sim::{Phase, Sortie};

impl App {
    pub(super) fn hud(&mut self, cmd: &str, v: &Value) -> Reply {
        let run = self
            .trail_run()
            .filter(|s| matches!(s.phase, Phase::Running | Phase::Paused))
            .ok_or("Pas de sortie en cours.")?;
        let clock = run.clock_s;
        let zone = run.rt.control.target;
        let zone_arg = v["zone"].as_u64().unwrap_or(zone.into()).clamp(1, 5) as u8;
        let free =
            run.pending.is_none() && !self.sortie_guard_open() && !crate::sortie::bilan_open();
        match cmd {
            "now" => {
                let water = run.rt.hydration.as_ref();
                let carbs = run
                    .rt
                    .fuel
                    .stock
                    .iter()
                    .fold(0., |total, f| total + f.glucides_g * f64::from(f.left));
                let q = run.samples.last().or(run.origin.as_ref());
                let conditions = run
                    .meteo
                    .conditions
                    .map(|c| json!({"label":c.label(),"temp":c.t_c,"wind":c.wind_kmh()}));
                let route = run.route.as_ref();
                let bounds = pyren3d_terrain::sortie::ui::effort_bounds(run, zone);
                Ok(json!({
                    "time":clock,"scene":run.scene_unix_s(),"zone":zone,"bounds":bounds,
                    "paused":run.phase==Phase::Paused,"free":free,"auto":run.auto,"finished":run.arrived,
                    "asking":run.setup.gestion==Gestion::Ask,"speed":self.sortie.mult_index,
                    "name":route.and_then(|r| r.name.as_deref()),"length":route.map(|r|r.total_m()),
                    "cursor":run.cursor_d,"distance":q.map_or(0.,|p|p.d),"alt":q.map(|p|p.h),
                    "slope":q.map_or(0.,|p|p.slope),"velocity":q.map_or(0.,|p|p.speed_mps),
                    "hr":q.map(|p|p.hr),"actual":q.map(|p|p.zone),"weather":conditions,
                    "energy":q.map_or(1.,|p|p.glycogen_frac),"breath":run.rt.state.souffle,
                    "water":water.map_or(0.,|w|w.water_left_l()),"capacity":water.map_or(0.,|w|w.capacity_l()),
                    "deficit":water.map_or(0.,|w|w.deficit()),"food":carbs,"digesting":run.rt.fuel.pending_g(),
                }))
            }
            "route" => {
                let r = run.route.as_ref().ok_or("Sortie libre")?;
                let mut climb = 0.;
                let mut profile = Vec::new();
                // Sum every segment before thinning points for the chart.
                for (i, p) in r.pts.iter().enumerate() {
                    if i > 0 {
                        climb += (p.h - r.pts[i - 1].h).max(0.);
                    }
                    if i % r.pts.len().div_ceil(480) == 0 || i + 1 == r.pts.len() {
                        profile.push([p.d, p.h, climb]);
                    }
                }
                let water: Vec<_> = r
                    .water
                    .iter()
                    .map(|w| json!({"m":w.d,"potable":w.potable}))
                    .collect();
                let huts: Vec<_> = r
                    .refuges
                    .iter()
                    .map(|h| json!({"m":h.d,"name":h.name}))
                    .collect();
                Ok(json!({"profile":profile,"water":water,"huts":huts}))
            }
            "pause" if free => {
                let resume = run.phase == Phase::Running;
                if resume {
                    self.sortie_key(TrailKey::Pause);
                }
                Ok(json!({"resume":resume}))
            }
            "resume" if free && run.phase == Phase::Paused => {
                self.sortie_key(TrailKey::Pause);
                Ok(json!({}))
            }
            "zone" if free => {
                self.dest_effort(&zone_arg.to_string());
                Ok(json!({}))
            }
            "plan" if free => {
                let plan = GhostRun::from_pause(run, zone_arg)
                    .ok_or("La projection nécessite un tracé suivi en mode automatique.")?;
                self.discover.forecast = Some(plan);
                self.forecast_step(Some(clock))
            }
            "next" if free && run.phase == Phase::Paused => self.forecast_step(Some(clock)),
            "cancel" => {
                self.discover.forecast = None;
                Ok(json!({}))
            }
            _ => Err("Terminez d’abord la décision en cours."),
        }
    }
}

pub(super) fn forecast_weather(s: &Sortie, start: u32) -> Vec<Value> {
    let mut values = Vec::new();
    if s.clock_s <= start {
        return values;
    }
    for i in 1..=4 {
        let duration = s.clock_s - start;
        if i > duration {
            break;
        }
        let t = start + duration * i / duration.min(4);
        let Some(q) = s.samples.get(t.saturating_sub(1) as usize) else {
            continue;
        };
        let unix = s.setup.start_unix_s + t as f64;
        if let Some(c) = s.setup.weather.at(unix, q.h) {
            values.push(
                json!({"at":unix,"m":q.d,"temp":c.t_c,"label":c.label(),"wind":c.wind_kmh()}),
            );
        }
    }
    values
}
