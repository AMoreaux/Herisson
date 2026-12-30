//! Manual steps driven by the physiological model, for Aventure and Course.
use super::{now_s, show_shore, ui, App, World};
use crate::app::{app_materiel, app_weather, now_ms};
use pyren3d_terrain::physio::materiel::{step_allowed, Class, Equip, Impact, Label, Missing};
use pyren3d_terrain::physio::model::{m_tech, Conditions, Surface};
use pyren3d_terrain::physio::params::Params;
use pyren3d_terrain::physio::thermique::ThermalWeather;
use pyren3d_terrain::sortie::sim::GearBlock;
use pyren3d_terrain::trail_mode::movement::Following;
use pyren3d_terrain::trail_mode::snap::SnapStatus;
use pyren3d_terrain::trail_mode::spec::BACK_FACTOR;
use pyren3d_terrain::trail_mode::speed::{free_step_with_climbing, Blocked, RunKeys, Terrain};

fn footing_advice(impact: Impact, missing: Missing, equipped: Equip) -> String {
    let surface = match impact.label {
        Label::Glacier => "Glacier",
        Label::Verglas => "Verglas",
        Label::Neve if impact.class == Class::Frozen => "Névé gelé",
        Label::Neve => "Névé",
        _ if impact.class == Class::Frozen => "Neige gelée",
        Label::NeigeFraiche => "Neige fraîche",
        _ => "Neige",
    };
    let action = match missing {
        Missing::Crampons if equipped.crampons => "Change de crampons.",
        Missing::Crampons => "Chausse des crampons.",
        Missing::Piolet if equipped.piolet => "Change de piolet.",
        Missing::Piolet => "Prends ton piolet.",
        Missing::Both => "Utilise des crampons et un piolet adaptés.",
    };
    // The equipment matrix uses the fall line, not the grade along the path.
    format!(
        "{surface} sur un versant à {:.0}°. {action}",
        impact.theta_deg
    )
}

impl App {
    pub(super) fn trail_drive_frame(&mut self, dt: f64) {
        let input = self.trail_steer(dt);
        let keys = RunKeys {
            forward: true,
            run: input.run || now_s() < self.trail.boost_until,
            ..RunKeys::default()
        };
        // The test drive repeats complete frames, including the model.
        let drive = self.trail.drive.as_ref().map(|d| d.time_scale);
        let mut total = (0., 0.);
        for _ in 0..drive.unwrap_or(1) {
            let (distance, seconds) = self.sortie_manual_frame(dt, keys);
            total.0 += distance;
            total.1 += seconds;
            if drive.is_some() && self.trail.drive.is_none() {
                break;
            }
        }
        if !self.trail.physio.as_ref().is_some_and(|p| p.run.rt.paused) {
            self.record_trail_step(total.0, total.1);
        }
    }

    pub(in crate::app) fn trail_physio_substep(&mut self, keys: RunKeys, dt: f64) -> f64 {
        let [x, y] = self
            .trail_world()
            .outside_walls([self.trail.free.x, self.trail.free.y]);
        self.trail.free.x = x;
        self.trail.free.y = y;
        let anchor = self
            .trail
            .adventure
            .as_ref()
            .and_then(|a| a.replay_anchor());
        let adventure = self.trail.adventure.is_some();
        // Keep sampling conditions and ticking physiology, but leave the
        // current GPS segment untouched until the walker gets up.
        let stationary = self.seat.is_some()
            || self
                .trail
                .adventure
                .as_ref()
                .is_some_and(|a| a.pack.camped());
        let can_walk = self.trail.adventure.as_ref().is_some_and(|a| {
            !stationary
                && !a.book.indoors
                && !a.party.paused()
                && a.pack.busy_s() == 0
                && !a.journey.stopped(&a.physio.run)
        });
        if can_walk {
            self.handoff_rendezvous();
        }
        let pursuit = self
            .trail
            .adventure
            .as_mut()
            .and_then(|a| a.follow.as_mut())
            .filter(|_| can_walk)
            .and_then(|f| f.steering([x, y]));
        let gps = can_walk
            .then(|| self.trail.walk.steering(&self.trail.free))
            .flatten();
        let guided_stage = gps.is_some()
            && pursuit.is_none()
            && self.trail.adventure.as_ref().is_some_and(|a| {
                let plan = &a.book.plan;
                a.party.size() > 1
                    && plan.traverse.is_some()
                    && plan
                        .next_id()
                        .and_then(|id| a.atlas.get(id))
                        .is_some_and(|site| {
                            self.trail
                                .free
                                .target
                                .is_some_and(|goal| site.at_door(goal))
                        })
            });
        let steering = pursuit.or(gps);
        let mut keys = keys;
        let course = if let Some((heading, _)) = steering {
            keys.forward = true;
            self.trail.free.course_deg = heading;
            heading
        } else {
            self.trail.free.course_deg
        };

        let p = [self.trail.free.x, self.trail.free.y];
        let swimming = self.trail_world().in_water(p[0], p[1]);
        let mut paths = Following {
            snapper: &mut self.trail.snapper,
            index: self.trail.snap_index.as_ref().map(|(_, index)| index),
            visible: self.trail_state.toggle.visible,
        };
        let guidance = if pursuit.is_some() {
            None
        } else {
            paths.guide(&self.trail.free, swimming, keys, dt)
        };
        let mut guide = guidance.map(|g| (g.tangent_deg, [0.0; 2]));
        self.trail.snap_status = paths.status();
        if let Some(drive) = self.trail.drive.as_mut() {
            match drive.guide(p) {
                Some(g) => guide = Some(g),
                None => {
                    self.trail.drive = None;
                    return 0.0;
                }
            }
        }
        let world = World {
            paths: self.trail_state.walking_paths(&self.layout),
            walls: &self.refuge_state.walls,
            layout: &self.layout,
            adventure,
            heights: &self.heights,
            bounds: &self.bounds,
            areas: self.trail_state.areas.as_deref(),
        };
        let mut free = self.trail.free;
        let (physio, conditions, approach) = if let Some(a) = self.trail.adventure.as_mut() {
            (
                Some(&mut a.physio),
                Some((&a.journey, &mut a.notice, &a.party, &a.pack)),
                a.approach.as_ref(),
            )
        } else {
            (self.trail.physio.as_mut(), None, None)
        };

        let Some(physio) = physio else {
            return 0.;
        };
        // Réaliste: the speed of the model at the effort of the
        // chosen HR zone (J / K, Maj relance), with the slope of the
        // DEM, the altitude, and the technicity of the snapped trail
        // and of the ground. Paused: nothing moves, nothing advances.
        let flags = world.areas.map(|a| a.footing(free.x, free.y));
        physio.surface = match flags {
            _ if swimming => Surface::Water,
            Some(f) if f.glacier => Surface::Glacier,
            Some(f) if f.scree => Surface::Scree,
            Some(f) if f.bare_rock => Surface::Rock,
            _ => Surface::Normal,
        };
        // Adventure evaluates the path underfoot independently of the
        // camera, the trail overlay and the steering method.
        let difficulty = if adventure {
            self.trail
                .snap_index
                .as_ref()
                .and_then(|(_, index)| index.nearest(p, 3.))
                .and_then(|c| self.trail_state.trails.get(c.way))
                .map(|t| t.difficulty)
        } else {
            match self.trail.snap_status {
                SnapStatus::On(way) => self.trail_state.trails.get(way).map(|t| t.difficulty),
                _ => None,
            }
        };
        physio.grade = difficulty.map(|d| d.grade().unwrap_or("non coté"));
        let altitude = if adventure {
            world
                .elevation(x, y)
                .unwrap_or(f64::from(self.elevation_min))
        } else {
            self.trail.feet[1]
        };
        // US-30: the weather at the runner's altitude — grip on the
        // technicity (wet rock and scree, fresh snow), heat on the
        // drift (displayed HR only; Ḗ unchanged).
        let weather = self.weather.at(altitude);
        let grip = weather.map(|c| c.grip()).unwrap_or_default();
        let tech_dry = m_tech(Params::v1(), difficulty, physio.surface);
        let tech = pyren3d_terrain::weather::m_tech_with_grip(
            Params::v1(),
            pyren3d_terrain::weather::MeteoParams::v1(),
            difficulty,
            physio.surface,
            grip,
        );
        physio.run.rt.mods = pyren3d_terrain::weather::physio_modifiers(
            pyren3d_terrain::physio::model::Modifiers::default(),
            weather.as_ref(),
        );
        physio.run.rt.mods.trail = Some(
            tech_dry > 1. || !matches!(difficulty, Some(pyren3d_terrain::Difficulty::Unrated)),
        );
        physio.run.rt.mods.wind_alignment = weather.filter(|_| !swimming).and_then(|c| {
            keys.direction(course)
                .map(|dir| c.wind_alignment(guide.map_or(dir, |g| g.0)))
        });
        // US-29: the apparent temperature at the runner drives g_T.
        if let Some(h) = physio.run.rt.hydration.as_mut() {
            h.apparent_c = weather.map(|c| c.apparent_c);
        }
        // US-31: the thermal balance reads t, RH, wind and rain at
        // the runner.
        if let Some(t) = physio.run.rt.thermal.as_mut() {
            t.weather = weather.as_ref().map(ThermalWeather::of);
        }
        // US-34: the matrix at the runner (class and θ of its 2 m
        // cell, frozen state of the weather now): the « sans
        // matériel » malus, the caps, the walking gait.
        let t_gear = now_ms();
        let height = |x: f64, y: f64| world.elevation(x, y);
        let areas = world.areas;
        let flags = |x: f64, y: f64| areas.map(|a| a.footing(x, y)).unwrap_or_default();
        // The equipment and snow model reads the surrounding hillside.
        let sampler = |x: f64, y: f64| {
            app_materiel::sample(&|x, y| world.natural_height(x, y), &flags, x, y, false)
        };
        let scene = adventure.then(|| physio.run.scene_unix_s());
        // A two-metre cache cell can straddle a narrow walkway and the bank.
        let mut ground = |x, y| {
            if world.on_deck(x, y) {
                Default::default()
            } else {
                let cell = self.gear.cache.get(x, y, &sampler);
                scene.map_or(cell, |time| {
                    pyren3d_terrain::aventure::seasonal_ground(cell, [x, y], time)
                })
            }
        };
        let ground_here = ground(free.x, free.y);
        let here_imp = physio
            .run
            .rt
            .gear
            .is_some()
            .then(|| physio.run.gear_eval(ground_here, altitude));
        let here_imp = here_imp.filter(|_| !swimming);
        physio.run.rt.mods.swimming = swimming;
        let tech = if swimming {
            1.
        } else {
            here_imp.map_or(tech, |i| {
                physio
                    .run
                    .gear_tech(tech, i, physio.surface, weather.is_some_and(|w| w.wet))
            })
        };
        if let Some(i) = here_imp {
            physio.run.rt.mods.v_max_mps = i.v_max;
            physio.run.rt.mods.walk_only = i.walk_only;
        }
        physio.run.apply_lighting();
        physio.run.manual_ground = Some(ground_here);
        physio.gear_here = here_imp;
        self.weather.realiste = Some(app_weather::RealisteWeather {
            m_tech: tech,
            m_tech_dry: tech_dry,
            grip,
            drift_scale: physio.run.rt.mods.drift_scale,
        });
        let boost = keys.run;
        let before = free;
        let mut rock = None;
        let mut refusal = None;
        let mut step = if physio.run.rt.paused || stationary {
            free.speed = 0.0;
            free.blocked = None;
            0.0
        } else {
            let target = physio.run.rt.control;
            let clipped = physio.run.apply_solo_limit(boost);
            let rt = &physio.run.rt;
            let (effort, _, _) = rt.effort(boost && clipped.is_none());
            let ford = if adventure && !swimming && !world.on_deck(free.x, free.y) {
                let heading = guide
                    .map(|g| g.0)
                    .or_else(|| keys.direction(course))
                    .unwrap_or(course);
                self.waterways.crossing(
                    glam::Vec2::new(free.x as f32, free.y as f32),
                    heading as f32,
                )
            } else {
                Default::default()
            };
            let distance = free_step_with_climbing(
                &mut free,
                keys,
                course,
                guide,
                dt,
                &world,
                |s, _shift, _glacier, back| {
                    let at = Conditions {
                        slope: s,
                        altitude_m: altitude,
                        m_tech: tech,
                        moving: true,
                    };
                    let v = ford.speed(rt.speed(effort, at));
                    if let Some((_, remaining)) = steering {
                        return v.min(remaining / dt);
                    }
                    if back {
                        v * BACK_FACTOR
                    } else {
                        v
                    }
                },
                |tx, ty, _, degrees| {
                    let (journey, _, _, pack) = conditions.as_ref()?;
                    if !can_walk || steering.is_some() || self.trail.drive.is_some() {
                        return None;
                    }
                    let footholds = [flags(before.x, before.y), flags(tx, ty)];
                    match journey.rock_step(&physio.run, pack, footholds, degrees) {
                        Ok(climb) => {
                            rock = Some(climb);
                            Some(climb.horizontal_mps)
                        }
                        Err(reason) => {
                            refusal = Some(reason);
                            None
                        }
                    }
                },
            );
            physio.run.rt.control = target;
            distance
        };
        if let Some((journey, notice, party, _)) = conditions.filter(|_| step > 0.) {
            let start = [before.x, before.y];
            let delta = [free.x - before.x, free.y - before.y];
            let mut scale = party.scale(start, delta);
            if guided_stage {
                scale = scale.min(party.guided_scale(&self.trail.walk, &self.nav.route, start));
            }
            if let Some(at) = anchor {
                scale = scale.min(pyren3d_terrain::aventure::Party::replay_scale(
                    at, start, delta,
                ));
            }
            free.x = before.x + delta[0] * scale;
            free.y = before.y + delta[1] * scale;
            // A shortened rope step can stop on the deck before reaching
            // the water, or just short of the deck while still swimming.
            if scale < 1. {
                free.swimming = world.in_water(free.x, free.y);
                free.on_glacier = !free.swimming && world.in_glacier(free.x, free.y);
            }
            free.speed *= scale;
            step *= scale;
            let dest = [free.x, free.y];
            if let Some(reason) = party
                .blocked(start, dest)
                .or_else(|| journey.blocked(&physio.run, start, dest))
            {
                free = before;
                free.speed = 0.;
                free.target = None;
                step = 0.;
                if *notice != reason || gps.is_some() {
                    ui::show_pill(&reason, 5., true, now_s());
                    *notice = reason;
                }
            }
        }
        // Aventure keeps the terrain penalties but lets the player take the risk.
        if let Some(hi) = here_imp.filter(|_| step > 0.0 && !free.swimming) {
            let tg = ground(free.x, free.y);
            let th = height(free.x, free.y).unwrap_or(altitude);
            let ti = physio.run.gear_eval(tg, th);
            if adventure && hi.missing.is_some() && ti.missing.is_none() {
                ui::hide_footing_advice();
            }
            match ti.missing.filter(|_| {
                !step_allowed(&hi, &ti)
                    && !approach.is_some_and(|path| path.allows([free.x, free.y], &ti))
            }) {
                Some(missing) if adventure => {
                    if hi.missing != Some(missing) {
                        ui::show_footing_advice(
                            footing_advice(ti, missing, physio.run.equip()),
                            now_s(),
                        );
                    }
                }
                Some(missing) => {
                    free.x = before.x;
                    free.y = before.y;
                    free.speed = 0.0;
                    step = 0.0;
                    let in_sac = physio
                        .run
                        .rt
                        .gear
                        .as_ref()
                        .is_some_and(|g| g.passage(missing, ti.class, ti.theta_deg).is_ok());
                    let block = GearBlock {
                        t_s: physio.run.clock_s,
                        d_m: physio.run.samples.last().map_or(0.0, |q| q.d),
                        x: before.x,
                        y: before.y,
                        h: altitude,
                        missing,
                        class: ti.class,
                        label: ti.label,
                        theta_deg: ti.theta_deg,
                        in_sac,
                    };
                    physio.run.note_block(Some(block));
                }
                None => physio.run.note_block(None),
            }
        }
        self.gear.frame_us = (now_ms() - t_gear) * 1_000.0;
        // US-32: the position integrates every frame (ZQSD stays
        // reactive); the model advances at 1 Hz in the run's step
        // (`sortie_manual_tick`), fed with what moved meanwhile.
        let _ = tech;
        physio.pending_m += step;
        physio.boost |= boost && step > 0.0;
        physio.slope = free.slope.value();
        physio.difficulty = difficulty;
        if let Some(frame) = physio.frame.as_mut() {
            frame.readout.speed_mps = free.speed;
        }
        if let Some(a) = self.trail.adventure.as_mut() {
            let committed = rock.filter(|_| step > 0.);
            a.off_route = committed.map(|r| r.uphill);
            a.rock_refusal = refusal;
            if committed.is_some() {
                a.rock_work = committed;
            }
        }
        if gps.is_some() {
            self.trail.walk.commit_step(&mut free, step);
        }

        let changed = self.trail.free.swimming != free.swimming;
        paths.finish(&mut free, keys, guidance, step, changed);
        self.trail.snap_status = paths.status();
        if changed {
            self.trail.stats.low = None;
            show_shore(free.swimming);
        }
        // A shortcut can cut across a steep bend. Retry only
        // the current leg, from the last legal position, at normal pace.
        if can_walk && matches!(free.blocked, Some(Blocked::Slope(_))) {
            if pursuit.is_some() {
                let a = self.trail.adventure.as_mut().unwrap();
                if a.follow.as_mut().unwrap().detour(&world, p) {
                    free.blocked = None;
                } else {
                    a.follow = None;
                    ui::show_pill("Suivi interrompu · pente trop raide", 4., true, now_s());
                }
            } else if gps.is_some() {
                let a = self.trail.adventure.as_ref().unwrap();
                let known = a.rendezvous.as_ref().map(|_| {
                    let mut cells = a.known_cells();
                    cells.insert(a.atlas.cell(p));
                    cells
                });
                let allowed = |line: &[[f64; 2]]| {
                    known
                        .as_ref()
                        .is_none_or(|cells| a.atlas.known_line(cells, line))
                        && a.journey.blocked_path(line).is_none()
                };
                if let Some(line) = crate::adventure_route::reroute(
                    &world,
                    &self.trail.walk,
                    &before,
                    &mut self.nav.route,
                    allowed,
                ) {
                    free.blocked = None;
                    self.trail.walk.start(&mut free, line);
                    self.trail.free = free;
                    self.clear_gps_ribbon();
                    self.refresh_adventure_eta();
                    self.save_adventure();
                    self.trail_place_free();
                    return step;
                }
            }
        }
        // A blocked passage stops steering but is not an arrival. Capture
        // the unconsumed bends before losing the runner's target.
        let ended = gps.is_some() && before.target.is_some() && free.target.is_none();
        if ended
            && before
                .target
                .is_some_and(|[x, y]| (x - free.x).hypot(y - free.y) > 1e-6)
        {
            self.remember_walk();
        }
        let mut reached = false;
        if let Some(a) = self.trail.adventure.as_mut() {
            if let Some(goal) = a.suspended.as_ref().and_then(|(path, _)| path.last()) {
                let gap = |x: f64, y: f64| (goal[0] - x).hypot(goal[1] - y);
                // A loop may start beside its finish. Only count a new arrival.
                if gap(before.x, before.y) > 1. && gap(free.x, free.y) <= 1. {
                    a.suspended = None;
                    reached = true;
                }
            }
        }
        self.trail.free = free;
        if ended || reached {
            self.save_adventure();
        }
        self.trail_place_free();
        step
    }
}
