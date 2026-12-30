use super::*;
use pyren3d_terrain::{aventure::Party, Difficulty};
use pyren3d_terrain::{
    physio::thermique::ThermalWeather,
    trail_mode::speed::{free_step_with_climbing, Blocked, FreeRunner, RunKeys},
};

impl State {
    // Movement orders point the walker towards the live GPS/manual target.
    // The entire travelled distance, vertical gain and speed are simulated
    // here, including when a client asks to move faster than its capacity.
    pub fn walk(
        &mut self,
        w: &World,
        run: &mut Sortie,
        aim: Point,
        effort: u8,
        boost: bool,
        advancing: bool,
    ) -> Result<(), String> {
        if self.journey.resting()
            || effort > 100
            || !aim.into_iter().all(f64::is_finite)
            || distance(aim, self.at) > 100.
        {
            return Err("Position trop éloignée du parcours vérifié.".into());
        }
        let here = self.at;
        let h = w.z(here)?;
        // The last predicted step can differ slightly from replay. While
        // inside, advance only time, never travel towards the client's aim.
        let len = if self.book.indoors {
            0.
        } else {
            distance(here, aim)
        };
        let heading = (aim[0] - here[0]).atan2(aim[1] - here[1]).to_degrees();
        let mut runner = FreeRunner::new(here[0], here[1], heading);
        runner.slope = self.slope;
        let (ground, surface, swimming) = w.at(here, run.scene_unix_s());
        let impact = run.gear_eval(ground, h);
        let wx = run
            .setup
            .weather
            .values_at(run.scene_unix_s())
            .map(|(v, s)| weather::conditions_at(weather::MeteoParams::v1(), &v, s, h));
        let difficulty = w.difficulty(here);
        let tech = weather::m_tech_with_grip(
            Params::v1(),
            weather::MeteoParams::v1(),
            difficulty,
            surface,
            wx.as_ref().map(|c| c.grip()).unwrap_or_default(),
        );
        run.rt.mods = weather::physio_modifiers(Modifiers::default(), wx.as_ref());
        run.rt.mods.trail = Some(
            pyren3d_terrain::physio::model::m_tech(Params::v1(), difficulty, surface) > 1.
                || !matches!(difficulty, Some(Difficulty::Unrated)),
        );
        run.rt.mods.swimming = swimming;
        if !swimming {
            run.rt.mods.v_max_mps = impact.v_max;
            run.rt.mods.walk_only = impact.walk_only;
        }
        run.apply_lighting();
        run.rt.control.set_intensity(effort);
        run.rt.mods.wind_alignment = wx.as_ref().map(|c| c.wind_alignment(heading));
        if let Some(t) = run.rt.thermal.as_mut() {
            t.weather = wx.as_ref().map(ThermalWeather::of);
        }
        if let Some(hydration) = run.rt.hydration.as_mut() {
            hydration.apparent_c = wx.as_ref().map(|c| c.apparent_c);
        }
        let movement_tech = if swimming {
            1.
        } else {
            run.gear_tech(tech, impact, surface, wx.is_some_and(|w| w.wet))
        };
        let mut moved_m = 0.;
        let parts = (1. / Params::v1().sortie.image_max_s).ceil() as u32;
        let dt = 1. / f64::from(parts);
        let effort = run.rt.effort(boost).0;
        let mut course = heading;
        let mut rock_work = None;
        for part in 0..parts {
            let remaining = len - moved_m;
            if remaining < 1e-6
                || self.journey.stopped(run)
                || self.pack.busy_s() > 0
                || self.pack.camped()
            {
                break;
            }
            let advance = |candidate: &mut FreeRunner, direction| {
                let start = [candidate.x, candidate.y];
                let mut rock = None;
                let moved = free_step_with_climbing(
                    candidate,
                    RunKeys {
                        forward: true,
                        run: boost,
                        ..Default::default()
                    },
                    direction,
                    None,
                    dt,
                    w,
                    |slope, _, _, _| {
                        run.rt
                            .speed(
                                effort,
                                Conditions {
                                    slope,
                                    altitude_m: h,
                                    moving: true,
                                    m_tech: movement_tech,
                                },
                            )
                            .min(remaining / dt)
                    },
                    |tx, ty, _, degrees| {
                        let footholds = [w.flags(start[0], start[1]), w.flags(tx, ty)];
                        let step = self
                            .journey
                            .rock_step(run, &self.pack, footholds, degrees)
                            .ok()?;
                        rock = Some(step);
                        Some(step.horizontal_mps)
                    },
                );
                (moved, rock)
            };
            // A straight chord between successive fixes can cut a switchback.
            // Try one traversable bearing for this tick, never combine speeds
            // or grant distance for rejected probes.
            let before = runner;
            let (mut step, rock) = advance(&mut runner, course);
            if matches!(runner.blocked, Some(Blocked::Slope(_))) {
                if part != 0 || !advancing || len < 0.5 {
                    break;
                }
                let mut best = len;
                for angle in [15., 30., 45., 60., 75.] {
                    for side in [-1., 1.] {
                        let direction = heading + angle * side;
                        let mut probe = before;
                        let (moved, work) = advance(&mut probe, direction);
                        let pos = [probe.x, probe.y];
                        let gap = distance(pos, aim);
                        if work.is_none()
                            && probe.blocked.is_none()
                            && gap < best
                            && self.journey.strict_segment(run, here, pos).is_ok()
                        {
                            best = gap;
                            runner = probe;
                            step = moved;
                            course = direction;
                        }
                    }
                    if best < len {
                        break;
                    }
                }
                if best >= len {
                    break;
                }
            }
            if distance([runner.x, runner.y], aim) > distance([before.x, before.y], aim) {
                runner = before;
                break;
            }
            if step > 0. && rock.is_some() {
                rock_work = rock;
            }
            moved_m += step;
            if runner.blocked.is_some() {
                return Err("Pente ou limite du massif.".into());
            }
        }
        // Substeps can overshoot a reached waypoint by a few floating-point
        // units and put a walker on the opposite side of a shoreline.
        let mut pos = [runner.x, runner.y];
        if moved_m > 0. && distance(pos, aim) < 1e-8 {
            pos = aim;
        }
        self.slope = runner.slope;
        let slope = runner.slope.value();
        self.journey.strict_segment(run, here, pos)?;
        run.manual_ground = Some(w.at(pos, run.scene_unix_s()).0);
        run.on_trail_bed = w.walking_paths().bed(pos[0], pos[1]).is_some();
        let input = ManualInput {
            pos: [pos[0], pos[1], w.z(pos)?],
            moved_m,
            slope,
            surface,
            difficulty,
            boost,
        };
        let out = if let Some(rock) = rock_work {
            self.journey.step_off_route(run, input, false, rock)
        } else {
            self.journey.step_on_ground(
                run,
                input,
                false,
                self.book.shelter_access(&w.atlas, pos),
                |x, y| w.walking_height([x, y]),
            )
        };
        if out.frame.is_none() {
            return Err("Pas refusé par le simulateur.".into());
        }
        self.pack.tick(run);
        self.at = pos;
        Ok(())
    }

    pub fn observe(&mut self, w: &World, run: &Sortie, now: f64, team: u8) {
        let Some(start) = run.origin.as_ref() else {
            return;
        };
        let pos = self.at;
        let altitude = w.walking_height(pos).unwrap_or(start.h);
        let origin = self
            .book
            .current
            .start
            .as_ref()
            .and_then(|id| w.atlas.get(id))
            .map(|s| (s.id.as_str(), s.name.as_str()));
        let wx = run.wx_now();
        let weather = wx.as_ref().map(|c| {
            let v = c.values();
            (
                c.wx(altitude).t_c,
                v.wind_kmh,
                v.rain_mm_h > 0.,
                v.snowfall_cm_h > 0.,
            )
        });
        let snow = run.manual_ground.map(|g| {
            matches!(g.winter, Winter::Neve | Winter::Snow)
                || wx.as_ref().is_some_and(|c| c.wx(altitude).fresh_snow)
        });
        self.book.records.tick(Reading {
            trip: &self.trip,
            origin,
            pos,
            start: [start.x, start.y],
            clock: run.clock_s,
            now: now as u64,
            distance: run.rt.session.distance_m,
            ascent: run.rt.session.ascent_m,
            pack_g: self.pack.mass_g(),
            team,
            weather,
            snow,
            day: self.journey.ambient() >= 0.55,
        });
        if run.rt.session.distance_m == 0. {
            return;
        }
        let (sites, _) = self.book.walk(
            &w.atlas,
            pos,
            run.clock_s,
            |p| w.height(p),
            |site| {
                (team > 1 || !Party::default().required(&site.id))
                    && self.journey.strict_segment(run, pos, pos).is_ok()
            },
        );
        for i in sites {
            let s = &w.atlas.sites[i];
            self.check_traverse(&s.id, (now * 1000.).round() as i64);
            self.journey.visit(
                run,
                &s.id,
                &s.name,
                s.family,
                s.altitude.unwrap_or(0.),
                s.iconic,
                s.guarded(),
            );
        }
    }
}
