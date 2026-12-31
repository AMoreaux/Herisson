//! Glue between the terrain simulation, the renderer and the local journal.
use super::{app_trail::drawn_ground, App};
use glam::{Mat4, Vec2, Vec3, Vec3Swizzles};
use pyren3d_terrain::{
    fauna::{
        anatomy::{close_pose, pose, Part},
        Activity, Population, Scene, Species,
    },
    physio::model::Surface,
    sortie::sim::Phase,
    trail_mode::spec::IDLE_BELOW_MPS,
    CameraMode, LocalProjection,
};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_name=pyrenWildlife)]
    fn publish(data: &str);
    #[wasm_bindgen(js_name=pyrenHabitat)]
    fn habitat() -> String;
    #[wasm_bindgen(js_name=pyrenFieldGuideOpen)]
    fn reading() -> bool;
}
pub(super) struct Fauna {
    pub pop: Population,
    camps: [Vec2; 4],
    pub(super) shelter: Option<crate::bivouac::Shelter>,
    batches: [Vec<Part>; 3],
    banners: crate::adventure_spindrift::Banners,
    pub(super) next: f64,
    saved_at: f64,
    run: Option<(u64, f64)>,
    pub seen: [u32; 7],
    last: Vec<f64>,
    watching: Vec<f32>,
    last_clock: f64,
    last_eye: Option<Vec3>,
}
impl Fauna {
    pub fn new(proj: &LocalProjection) -> Self {
        let [time, x, z] = serde_json::from_str::<[f64; 3]>(&habitat()).unwrap_or_default();
        let mut pop = Population::new(proj, if (0.0..1e9).contains(&time) { time } else { 0. });
        let p = Vec2::new(x as f32, z as f32);
        if p.distance(pop.animals[0].home) < 1000. {
            pop.animals[0].point = p;
        }
        Self {
            pop,
            camps: crate::bivouac::sites(proj),
            shelter: None,
            batches: Default::default(),
            banners: Default::default(),
            next: 0.,
            saved_at: -1e5,
            run: None,
            seen: [0; 7],
            last: vec![-1e5; 64],
            watching: vec![0.; 64],
            last_clock: 0.,
            last_eye: None,
        }
    }
}
impl App {
    pub(super) fn camp_fire_allowed(&self) -> bool {
        self.weather
            .conditions
            .is_none_or(|c| c.wind_mps < 6. && c.precip_mm_h <= 0. && !c.snowing && !c.fresh_snow)
    }

    pub(super) fn fauna_frame(&mut self, view: Mat4, dt: f32) {
        let calm = self.camp_fire_allowed();
        if let Some(a) = self.trail.adventure.as_mut() {
            use crate::bivouac::CampFire;
            a.fire = if !a.pack.camped() || a.journey.resting() {
                CampFire::Off
            } else if a.pack.pitched_shelter().is_none() {
                CampFire::Building
            } else {
                a.fire.update(self.fauna.shelter.as_ref(), calm)
            };
        }
        if !calm {
            if let Some(camp) = &mut self.personal_camp {
                camp.lit = false;
            }
        }
        let now = self.last_time;
        let eye = self.camera.position;
        let eye2 = eye.xz();
        let inside_tent = self.tent_view().is_some();
        let exit = self.tent_exit();
        let trail = self.mode == CameraMode::Trail;
        let discovery = self.walking_landscape();
        let walker = self.mode == CameraMode::Ground;
        let feet = self.trail.feet;
        let runner = if trail {
            Some(Vec2::new(feet[0] as f32, feet[2] as f32))
        } else {
            walker.then_some(eye2)
        };
        let mut speed = if trail {
            self.trail.speed as f32
        } else {
            self.fauna
                .last_eye
                .map_or(0., |p| p.distance(eye) / dt.max(0.01))
        };
        self.fauna.last_eye = Some(eye);
        let wing = self.paraglider_pose();
        if wing.is_some_and(|p| p.phase == pyren3d_terrain::paraglider::Phase::Flying) {
            // Ground speed is not a walking cadence.
            speed = 0.;
        }
        let run = self.trail_run();
        let replay = trail && !self.trail.sub.keyboard();
        let practice = self.trail.school.is_some();
        let playing = if let Some(s) = &self.trail.school {
            !s.paused()
        } else {
            !self.dawn.as_ref().is_some_and(|d| d.paused)
                && !reading()
                && self.trail.adventure.as_ref().is_none_or(|a| {
                    !a.playback.paused()
                        && !a.journey.resting()
                        && !a.journey.waiting()
                        && a.wake.is_none()
                        && a.departure.is_none()
                })
                && (!replay || self.trail.playback.playing)
                && run.is_none_or(|r| r.phase == Phase::Running)
        };
        let session = run.map(|r| {
            (
                self.trail.physio.as_ref().unwrap().version,
                r.setup.start_unix_s,
            )
        });
        let sim_clock = run.map_or(0., |r| f64::from(r.clock_s));
        let rate = if replay {
            self.trail.playback.multiplier()
        } else {
            self.trail_time_multiplier()
        };
        if speed > 0.1 && run.is_some_and(|r| r.equip().batons) {
            speed += if self.trail.physio.as_ref().is_some_and(|p| {
                matches!(p.surface, Surface::Rock | Surface::Scree | Surface::Gravel)
            }) {
                1.6
            } else {
                0.4
            };
        }
        let Some(gpu) = &self.gpu else { return };
        let sun = gpu.lighting.elevation_deg;
        let weather = self.weather.scene_conditions.as_ref();
        let adventure = discovery && self.trail.adventure.is_some();
        let scene = Scene {
            adventure,
            cloud: weather.map_or(0., |w| w.cloud as f32),
            runner,
            speed,
            wind: Vec2::new(gpu.wind[0], gpu.wind[1]),
            rain: weather.map_or(0., |w| w.precip_mm_h as f32),
            snow: weather.is_some_and(|w| w.snowing || w.fresh_snow),
            sun,
        };
        let stamp = run.map_or_else(
            || self.trail.sun.unwrap_or_else(|| self.scene_unix_ms()),
            |r| r.scene_unix_s() * 1000.,
        );
        let visibility = weather.map_or(20000., |w| w.visibility_m as f32);
        let insect = self.firefly();
        let passing = self.hiker_contact();
        let wing_time = wing.map_or(0., |p| p.elapsed_s as f32);
        let Some(gpu) = &mut self.gpu else { return };
        let f = &mut self.fauna;
        if session != f.run || sim_clock + 1. < f.last_clock {
            f.last_clock = sim_clock;
            f.run = session;
            f.seen = [0; 7];
            f.last.fill(-1e5);
            f.watching.fill(0.);
        }
        // Keep sub-second motion smooth while following actual simulated
        // seconds, including the governor slowing autoplay down.
        let elapsed = if !playing {
            0.
        } else if session.is_some() {
            let target = (f.last_clock + dt as f64 * rate).clamp(sim_clock, sim_clock + 0.999);
            let d = target - f.last_clock;
            f.last_clock = target;
            d.clamp(0., 6.) as f32
        } else {
            dt * rate as f32
        };
        let stride = self.relief.stride();
        let height = |p: Vec2| {
            drawn_ground(
                &self.layout,
                &self.heights,
                &self.trail.drawn,
                stride,
                p.x as f64,
                p.y as f64,
            )
        };
        let land = |p: Vec2| {
            let (x, y) = (p.x as f64, p.y as f64);
            if self
                .trail_state
                .areas
                .as_ref()
                .is_some_and(|a| a.in_water(x, y) || a.in_glacier(x, y))
            {
                None
            } else {
                height(p)
            }
        };
        f.pop.advance(elapsed, eye, scene, &land);
        for b in &mut f.batches {
            b.clear();
        }
        if let Some(w) = weather.filter(|_| {
            playing
                && !self.weather.reduced
                && !self.nav.overview()
                && !inside_tent
                && self.race.is_none()
                && self.dawn.is_none()
                && (walker || self.mode == CameraMode::Flight || discovery)
                && eye.y > 1950.
                && eye.y < 3950.
        }) {
            let snow = crate::adventure_spindrift::Snow {
                pack: &self.weather.snowpack,
                weather: w,
            };
            f.banners
                .draw(dt, eye2, scene.wind, &snow, &height, &mut f.batches[2]);
        }
        let mut drift = 0.;
        if let Some(a) = &mut self.trail.adventure {
            use pyren3d_terrain::trail_mode::skeleton::gesture::Gesture;
            let on_trail = adventure
                && playing
                && !self.nav.overview()
                && self.dawn.is_none()
                && !inside_tent
                && !a.book.indoors
                && !a.party.paused();
            let outdoors = on_trail && !self.weather.reduced;
            if let Some(w) = weather.filter(|_| outdoors) {
                let snow = crate::adventure_spindrift::Snow {
                    pack: &self.weather.snowpack,
                    weather: w,
                };
                let here = Vec2::new(feet[0] as f32, feet[2] as f32);
                a.spindrift.advance(dt, here, scene.wind, &snow, &height);
                let solid = |p: Vec2| {
                    if self
                        .trail_state
                        .areas
                        .as_ref()
                        .is_some_and(|areas| areas.in_water(p.x as f64, p.y as f64))
                    {
                        None
                    } else {
                        height(p)
                    }
                };
                a.spindrift.draw(here, &snow, &solid, &mut f.batches[2]);
                a.footprints
                    .bury(dt, |p, h| a.spindrift.intensity(p, h, &snow));
                drift = a.spindrift.intensity(here, feet[1] as f32, &snow);
            }
            let visible = outdoors
                && gpu.runner.visible
                && self.seat.is_none()
                && !self.trail.free.swimming
                && self.trail.swim.blend < 0.1
                && eye.distance_squared(Vec3::from_array(feet.map(|p| p as f32))) < 45. * 45.;
            if outdoors && !a.pack.camped() && !self.trail.free.swimming {
                a.scree
                    .advance(dt, Vec2::new(feet[0] as f32, feet[2] as f32), land, |p| {
                        self.relief.lidar.sample(p)
                    });
                a.scree.draw(&mut f.batches[2]);
            } else if playing {
                a.scree = Default::default();
            }
            if let Some(w) = weather.filter(|_| outdoors && !a.pack.camped()) {
                a.powder.advance(dt, w, drift, a.gestures.motion);
                if visible {
                    a.powder.draw(scene.wind, &mut f.batches[2]);
                }
            }
            let air = (on_trail && !a.pack.camped() && !self.trail.free.swimming).then(|| {
                crate::adventure_breath::Air {
                    temperature: weather.map_or(15., |w| w.t_c as f32),
                    wind: scene.wind * (1. + 0.5 * drift),
                    effort: if self.trail.speed >= IDLE_BELOW_MPS {
                        a.physio.run.last_readout.map_or(0., |r| r.vo2r as f32)
                    } else {
                        0.
                    },
                    gesture: a
                        .ledge
                        .airflow()
                        .or_else(|| a.scramble.airflow())
                        .or_else(|| {
                            a.gestures
                                .motion
                                .filter(|m| m.gesture == Gesture::Breath)
                                .map(|m| m.airflow())
                        })
                        .or_else(|| a.ridge.as_ref()?.airflow())
                        .or_else(|| {
                            let hunger = a.physio.run.rt.hunger() as f32;
                            (hunger > 0.).then(|| {
                                let t = (now * 0.001) as f32;
                                hunger * 0.72 * (4.8 * t + 0.45 * (2.1 * t).sin()).sin()
                            })
                        }),
                }
            });
            a.breath.frame(
                dt,
                a.head.take().filter(|_| visible),
                air,
                &mut f.batches[2],
            );
        }
        let poll = now >= f.next;
        if poll && adventure && playing && trail {
            if let Some(a) = &mut self.trail.adventure {
                if self.dawn.is_none() && !a.book.indoors && !inside_tent {
                    a.footprints.observe_isards(
                        Vec2::new(feet[0] as f32, feet[2] as f32),
                        &f.pop.animals,
                        &self.weather.snowpack,
                        &land,
                    );
                }
                let view = crate::adventure_gaze::View {
                    eye: Vec3::from_array(feet.map(|p| p as f32)) + Vec3::Y * 1.65,
                    heading: self.trail.heading as f32,
                    range: if sun > -5. { visibility * 0.6 } else { 0. },
                    terrain: &height,
                    land: &land,
                    trees: &|eye, to| self.vegetation.tree_on_ray(eye, to),
                };
                a.gestures
                    .gaze
                    .observe(view, &f.pop.animals, &self.trail_state.lakes);
            }
        }
        let mut visible = [false; 64];
        let mut sources = Vec::new();
        let mut records = Vec::new();
        let heading = self.camera.heading_deg.to_radians();
        let right = Vec3::new(heading.cos(), 0., -heading.sin());
        let forward =
            crate::project::camera_forward(self.camera.heading_deg, self.camera.pitch_deg);
        let up = forward.cross(right);
        for (id, a) in f.pop.animals.iter_mut().enumerate() {
            let species = a.species;
            let bird = species.bird();
            let range = species.range();
            if a.activity == Activity::Shelter
                || eye2.distance_squared(a.point) > (range * 2.7).powi(2)
            {
                // The camera can take a few frames to reach a resumed walk.
                // Keep a pending whistle only while the sentry is upright.
                if !(adventure && species == Species::Marmot && a.activity == Activity::Alert) {
                    a.alarm = false;
                }
                continue;
            }
            let y = if bird {
                a.altitude
            } else if let Some(h) = land(a.point) {
                h
            } else {
                continue;
            };
            let root = Vec3::new(a.point.x, y, a.point.y);
            let target = root + Vec3::Y * if bird { 0. } else { species.size() * 0.72 };
            let rel = target - eye;
            let distance = rel.length();
            if distance > range * 2.7 {
                continue;
            }
            let clip = view * target.extend(1.);
            let in_frame =
                clip.w > 0. && clip.z > 0. && clip.x.abs() < clip.w && clip.y.abs() < clip.w;
            let draw = clip.w > 0.
                && clip.x.abs() < clip.w + species.size() * 3.
                && clip.y.abs() < clip.w + species.size() * 3.;
            if draw {
                let normal = if bird {
                    Vec3::Y
                } else {
                    let e = species.size() * 0.43;
                    let diff = |d: Vec2| {
                        height(a.point - d * e).unwrap_or(y) - height(a.point + d * e).unwrap_or(y)
                    };
                    let n = Vec3::new(diff(Vec2::X), 2. * e, diff(Vec2::Y)).normalize();
                    if n.y
                        < match species {
                            Species::Cow | Species::Sheep => 0.78,
                            Species::Isard => 0.48,
                            _ => 0.59,
                        }
                    {
                        continue;
                    }
                    n
                };
                let detail = distance < range * 0.39;
                let clock = (a.animation_time(f.pop.time, scene) % 3600.) as f32;
                if detail && !crate::ortho::illustrated() && self.mobile.is_none() {
                    // Match the visible triangle without feeding visual relief
                    // into escape behaviour, spotting or the field journal.
                    let (origin, up) = if bird {
                        (root, normal)
                    } else {
                        self.relief
                            .lidar
                            .sample(a.point)
                            .map_or((root, normal), |(h, n)| {
                                (
                                    Vec3::new(root.x, h, root.z),
                                    normal.lerp(n, 0.45).normalize(),
                                )
                            })
                    };
                    if crate::relief::cinematic() {
                        pyren3d_terrain::fauna::anatomy::cinema_pose(
                            a,
                            origin,
                            up,
                            clock,
                            &mut f.batches[0],
                        );
                    } else {
                        close_pose(a, origin, up, clock, &mut f.batches[0]);
                    }
                } else {
                    pose(
                        a,
                        root,
                        normal,
                        clock,
                        detail,
                        &mut f.batches[usize::from(!detail)],
                    );
                }
            }
            if !poll {
                continue;
            }
            let alarm = std::mem::take(&mut a.alarm);
            let may_see = playing
                && !practice
                && !self
                    .trail
                    .adventure
                    .as_ref()
                    .is_some_and(|a| a.book.indoors)
                && in_frame
                && draw
                && (walker || trail || self.mode == CameraMode::Flight)
                && sun > -5.
                && distance < range.min(visibility * 0.6);
            if !may_see && distance > 160. {
                continue;
            }
            let n = (distance / 3.).ceil().clamp(4., 100.) as usize;
            let clear = (1..n).all(|i| {
                let p = eye.lerp(target, i as f32 / n as f32);
                height(p.xz()).is_some_and(|h| h < p.y)
            });
            if playing && distance < 160. && (walker || trail || self.mode == CameraMode::Flight) {
                sources.push(serde_json::json!([
                    id,
                    species as u8,
                    rel.dot(right),
                    rel.dot(up),
                    -rel.dot(forward),
                    clear,
                    alarm,
                    a.moving,
                    a.seed
                ]));
            }
            let g = a.group;
            if may_see && clear && !visible[g] {
                if trail && self.trail.eye_pitch.is_none() {
                    let runner = Vec3::new(feet[0] as f32, feet[1] as f32, feet[2] as f32);
                    let t =
                        (runner - eye).xz().dot(rel.xz()) / rel.xz().length_squared().max(0.001);
                    let offset = eye + rel * t - runner;
                    if (0.0..1.0).contains(&t)
                        && (0.0..1.79).contains(&offset.y)
                        && offset.xz().length() < 0.22
                    {
                        continue;
                    }
                }
                if self.vegetation.tree_on_ray(eye, target) {
                    continue;
                }
                visible[g] = true;
                f.watching[g] += 1.;
                if f.watching[g] >= 3. && now - f.last[g] > 90000. {
                    f.last[g] = now;
                    if session.is_some() {
                        f.seen[species as usize] += 1;
                    }
                    records.push(serde_json::json!({
                        "kind":species as u8,
                        "frame":[0.5+0.5*clip.x/clip.w,0.5-0.5*clip.y/clip.w],
                        "stamp":stamp, "alt":y.round(),"metres":distance.round(),
                        "snow":scene.snow, "rain":scene.rain, "wind":scene.wind.length(),
                        "sun":sun,"temp":weather.map(|w|w.t_c)
                    }));
                } else if f.watching[g] >= 3. {
                    f.last[g] = now;
                }
            }
        }
        // Air cues use the very same columns as lift. They never enter
        // wildlife discovery, stamps or followers' navigation targets.
        gpu.thermal_clouds = [[0.; 4]; 3];
        if trail {
            let time = wing_time;
            for (slot, cue) in gpu.thermal_clouds.iter_mut().zip(self.trail.flight_cues()) {
                let [x, y, z] = cue.cloud.map(|n| n as f32);
                *slot = [x, z, y, (cue.strength_mps as f32 / 4.).min(1.)];
                let [x, y, z] = cue.bird.map(|n| n as f32);
                for seed in [0.14, 0.63] {
                    let bird = pyren3d_terrain::fauna::Animal::thermal_glider(
                        Vec3::new(x, z, y),
                        time,
                        seed,
                    );
                    let root = Vec3::new(bird.point.x, bird.altitude, bird.point.y);
                    if land(bird.point).is_some_and(|h| h + 8. < root.y) {
                        pose(&bird, root, Vec3::Y, time, false, &mut f.batches[1]);
                    }
                }
            }
        }
        gpu.camp = if let Some(a) = self.trail.adventure.as_ref() {
            if let Some(shelter) = f
                .shelter
                .filter(|_| trail && !self.nav.overview() && !inside_tent)
            {
                let coffee = a
                    .pack
                    .coffee_progress()
                    .map(|progress| crate::bivouac::Coffee {
                        progress,
                        wind: scene.wind,
                        temperature: weather.map_or(8., |w| w.t_c as f32),
                        seconds: if super::app_map::reduced_motion() {
                            0.
                        } else {
                            a.wake.map_or(
                                f.last_clock as f32 / pyren3d_terrain::aventure::SPEED as f32,
                                |w| w.elapsed as f32,
                            )
                        },
                    });
                use crate::bivouac::Evening;
                if let Some(Evening::Dinner(shot)) = a.evening {
                    shot.draw(&mut f.batches[0]);
                    shot.steam(
                        scene.wind,
                        weather.map_or(8., |w| w.t_c as f32),
                        &mut f.batches[2],
                    );
                } else if let Some(Evening::Bedtime(shot)) = a.evening {
                    shot.draw(&mut f.batches[0]);
                    shot.steam(&mut f.batches[2], scene.wind);
                } else if let Some(Evening::Pitch(shot)) = a.evening {
                    shot.draw(&mut f.batches[0]);
                } else if let Some(shot) = exit {
                    shot.draw(&mut f.batches[0]);
                } else if let Some(shot) = a.departure {
                    shot.draw(&mut f.batches[0]);
                } else {
                    shelter.draw(&mut f.batches[0], coffee.is_some());
                }
                if let Some(coffee) = coffee {
                    coffee.steam(shelter, &mut f.batches[2]);
                }
                gpu.lantern = shelter.light();
                if let Some(Evening::Bedtime(shot)) = a.evening {
                    shot.draw_hearth(&mut f.batches[0], scene.wind)
                } else {
                    shelter.draw_hearth(
                        &mut f.batches[0],
                        a.fire,
                        scene,
                        gpu.cover[3],
                        match a.evening {
                            Some(Evening::Pitch(shot)) => shot.glow(),
                            _ => 1.,
                        },
                    )
                }
            } else {
                [0.; 4]
            }
        } else if discovery && self.trail.adventure.is_none() && !self.nav.overview() {
            crate::bivouac::draw(
                &f.camps,
                self.personal_camp,
                eye,
                land,
                scene,
                gpu.cover[3],
                &mut f.batches[0],
            )
        } else {
            [0.; 4]
        };
        if let Some(d) = self
            .dawn
            .as_ref()
            .filter(|d| d.story == crate::parenthese::Story::Dream)
        {
            crate::bivouac::dreamer(
                &mut f.batches[0],
                Vec3::from_array(feet.map(|p| p as f32)),
                d.seconds(),
            );
        }
        if let Some(d) = &self.dawn {
            if let crate::parenthese::Story::Tale(k) = d.story {
                if d.christmas.is_some() {
                    for (anchor, site) in self.refuge_state.world.iter().zip(&gpu.buildings.sites) {
                        if eye.distance(*anchor) > 160. {
                            continue;
                        }
                        if let Some(site) = site {
                            let base = *anchor
                                - Vec3::Y * (site.model.top + pyren3d_terrain::MARKER_LIFT_M);
                            crate::bivouac::christmas::garlands(
                                &mut f.batches[0],
                                base,
                                &site.model,
                            );
                        }
                    }
                }
                crate::bivouac::tales::scenery(
                    &mut f.batches[0],
                    d,
                    k,
                    eye,
                    |p| {
                        height(p).map(|h| {
                            if k == crate::parenthese::Tale::Christmas {
                                self.refuge_state.surface(&gpu.buildings.sites, p.x, p.y, h)
                            } else {
                                h
                            }
                        })
                    },
                    gpu.cover[3] == 0.,
                );
            }
        }
        if let Some(insect) = insect {
            insect.draw(&mut f.batches[0]);
            if gpu.camp[3] == 0. {
                gpu.lantern = insect.light();
            }
        }
        if let Some(d) = self
            .dawn
            .as_ref()
            .filter(|d| d.story == crate::parenthese::Story::Firefly)
        {
            let t = if gpu.cover[3] == 0. {
                0.
            } else {
                d.seconds() as f32
            };
            for at in [5., 9., 173.] {
                let shot = d.firefly_shot(at);
                let p = shot.point.as_vec2();
                if p.distance(eye2) < 60. {
                    let ground = height(p).unwrap_or(shot.altitude as f32);
                    crate::bivouac::bats(&mut f.batches[0], Vec3::new(p.x, ground, p.y), t);
                }
            }
            for at in [6., 172.] {
                let elapsed = t - at;
                if elapsed.abs() < 4. {
                    let shot = d.firefly_shot(at.into());
                    let origin = Vec3::new(
                        shot.point.x as f32,
                        shot.altitude as f32,
                        shot.point.y as f32,
                    );
                    let dir = crate::project::camera_forward(shot.bearing as f32, 0.);
                    crate::bivouac::swoop(&mut f.batches[0], origin, dir, elapsed);
                }
            }
        }
        if poll {
            f.next = now + 100.;
            for (g, seen) in visible.iter().enumerate() {
                if !seen {
                    f.watching[g] = 0.;
                }
            }
            let bear = f.pop.animals[0].point;
            let save = !practice && self.dawn.is_none() && now - f.saved_at >= 3000.;
            if save {
                f.saved_at = now;
            }
            // In Aventure the drone can be over the next hillside. Keep the
            // habitat and streams on the path, oriented like the camera.
            let pebble = self
                .trail
                .adventure
                .as_mut()
                .filter(|_| adventure && playing)
                .and_then(|a| {
                    a.scree.impact(
                        Vec3::from_array(feet.map(|p| p as f32)) + Vec3::Y * 1.55,
                        right,
                    )
                });
            let active = self
                .trail
                .adventure
                .as_ref()
                .filter(|a| !practice && !a.playback.paused());
            let areas = self.trail_state.areas.as_ref();
            let ground = areas
                .map(|a| a.flags_at(feet[0], feet[2]))
                .unwrap_or_default();
            // The sleeper stays at camp even while the dream camera travels.
            // Keep the real weather separate from the story's scene_conditions.
            let night = active
                .filter(|_| !self.dawn.as_ref().is_some_and(|d| d.paused))
                .and_then(|a| {
                    a.journey.camp_sleep()?;
                    let kit = a.pack.camp_view()?;
                    let depth = match a.evening {
                        Some(crate::bivouac::Evening::Bedtime(s)) => s.inside(),
                        _ => 1.,
                    };
                    let wx = self.weather.conditions.as_ref();
                    let facing = kit.site.map(|site| f64::from(site) * 45. + 180.);
                    let angle = facing
                        .zip(wx)
                        .map(|(door, w)| (w.wind_dir_deg - door).to_radians());
                    Some(serde_json::json!({
                        "depth":depth, "tarp":kit.shelter.starts_with("tarp-"),
                        "dreamRemaining":a.dream_remaining(),
                        "altitude":feet[1], "forest":ground.forest,
                        "wind":wx.map_or(0.,|w|w.wind_kmh()),
                        "gust":wx.map_or(0.,|w|w.gust_mps*3.6),
                        "headwind":angle.map_or(0.,f64::cos),
                        "pan":angle.map_or(0.,f64::sin),
                        "rain":wx.filter(|w| !w.snowing).map_or(0.,|w|w.precip_mm_h),
                        "snow":wx.is_some_and(|w|w.snowing || w.fresh_snow),
                    }))
                });
            let ridge = active.and_then(|a| a.ridge.as_ref());
            let departure = active.and_then(|a| a.departure);
            let wake_seconds = active.and_then(|a| {
                a.wake
                    .map(|w| w.elapsed)
                    .or_else(|| a.departure.filter(|_| a.slept_here).map(|d| d.elapsed))
            });
            let on_path = (adventure || practice)
                && self.dawn.is_none()
                && self.nav.view != super::app_navigation::View::Free;
            let person = Vec3::from_array(feet.map(|p| p as f32));
            let ear = if on_path || night.is_some() {
                person + Vec3::Y * 1.6
            } else {
                eye
            };
            let water = self.waterways.sounds(ear, height).map(|pos| {
                pos.map(|p| {
                    let rel = p - ear;
                    [rel.dot(right), rel.dot(up), -rel.dot(forward)]
                })
            });
            // In the atlas the listener stays on the path, not hundreds of
            // metres above it. Detached ground views follow the camera.
            let landscape = discovery.then(|| {
                let [x, altitude, z] = if self.nav.overview() || on_path || night.is_some() {
                    feet
                } else {
                    [
                        eye.x as f64,
                        height(eye2).unwrap_or(eye.y) as f64,
                        eye.z as f64,
                    ]
                };
                let flags = areas.map(|a| a.flags_at(x, z)).unwrap_or_default();
                let shore = areas.and_then(|a| a.shore_distance_m(x, z, 55.));
                let [cx,cy,cz,fire] = gpu.camp;
                let delta = Vec3::new(cx,cy,cz)-ear;
                let walker = if adventure && self.nav.overview() { Vec3::ZERO } else {
                    departure.map_or(person, |d| d.actor(person).0) - eye
                };
                // All moving clips share one cycle. Sample the contact side
                // rather than synthesizing a cadence from simulation time.
                let stride = (adventure && wing.is_none() && playing && !self.nav.overview()
                    && !self.trail.free.swimming && self.trail.speed >= IDLE_BELOW_MPS
                    && self.trail.rig.is_some())
                    .then(|| u8::from(self.trail.phases[1] >= 0.5))
                    .or_else(|| departure?.contact(self.trail.rig.as_ref()?, person));
                let ledge = active.filter(|_| stride.is_some() && adventure).map_or(0.,|a|a.ledge.turn());
                let breath = active.filter(|_| adventure && playing && !self.nav.overview())
                    .map_or(0., |a| a.breath.airflow);
                let winter = if adventure && !ground.water {
                    use pyren3d_terrain::weather::{atmo::temperature_at, MeteoParams};
                    let temp = weather.map(|w| temperature_at(MeteoParams::v1(), w.t_c, w.altitude_m, feet[1]));
                    crate::footprints::winter_footing(self.weather.snowpack.cover(person.y), ground.glacier, temp)
                } else if !adventure && (scene.snow || ground.glacier) {
                    Some("snow")
                } else { None };
                let footing = winter.unwrap_or(if ground.scree || ground.bare_rock {"stone"} else if ground.forest {"leaves"} else {"grass"});
                let companion = passing.filter(|_| adventure && playing && !self.nav.overview())
                    .map(|(feet, stride)| {
                        let delta = feet - eye;
                        serde_json::json!({"stride":stride,"moving":true,"adventure":true,
                            "walkerPan":delta.normalize_or_zero().dot(right),"walkerDistance":delta.length()})
                    });
                let team=self.dawn.as_ref().filter(|d| d.story==crate::parenthese::Story::Storm).map(|d|{
                    d.team().map(|runner|{
                        let p=runner.point.as_vec2();
                        let delta=Vec3::new(p.x,height(p).unwrap_or(feet[1] as f32),p.y)-eye;
                        serde_json::json!({"stride":(runner.phase*2.).floor(),"moving":runner.moving,
                            "walkerPan":delta.normalize_or_zero().dot(right),"walkerDistance":delta.length()})
                    })
                });
                let mut audio = serde_json::json!({
                    "adventure":adventure || practice, "practice":practice, "stride":stride, "campNight":night, "breath":breath,
                    "ridge":ridge.and_then(|r| r.cue()),
                    "ridgeGust":ridge.map_or(0., |r| r.gust()).max(drift).max(0.55*ledge.abs()).max(active.filter(|_| adventure && playing).map_or(0.,|a|a.wind_brace)),
                    "panorama":adventure && (self.seat.is_some() || self.canvas.has_attribute("data-panorama")),
                    "story":self.dawn.as_ref().map(|d|d.story.id()),
                    "team":team, "companion":companion,
                    "walkerDistance":walker.length(),
                    "walkerPan":walker.normalize_or_zero().dot(right),
                    "footing":footing, "pebble":pebble,
                    "poleStone":stride.is_some_and(|foot|active.is_some_and(|a| a.poles.stone==Some(usize::from(foot)))) ,
                    "crampons":adventure && footing=="ice" && active.is_some_and(|a| a.physio.run.equip().crampons),
                    "meteor":gpu.meteor[0][3]>0.,
                    "dawn":self.dawn.as_ref().map(|d|d.time),
                    "storySeconds":self.dawn.as_ref().map(|d|d.seconds()),
                    "sleepRemaining":self.trail.adventure.as_ref().and_then(|a|a.journey.rest_remaining()),
                    "storage":self.handling.filter(|_| playing && !self.trail.free.swimming && active.is_none_or(|a| adventure && !a.book.indoors && !a.pack.camped())).map(|m| m.sound()),
                    "wakeSeconds":wake_seconds, "zip":exit.and_then(|s|s.opening()),
                    "tunnel":self.dawn.as_ref().map(|d|d.tunnel()),
                    "walking":self.dawn.as_ref().map(|d|d.walking()),
                    "morning":self.dawn.as_ref().is_some_and(|d|d.story==crate::parenthese::Story::Dawn),
                    "thunder":self.weather.strike.and_then(|s|s.thunder(now,right.xz())),
                    "fire":fire.max(0.), "fireDistance":delta.length(), "firePan":delta.normalize_or_zero().dot(right),
                    "windPan":scene.wind.normalize_or_zero().dot(right.xz()),
                    "altitude": altitude, "forest": flags.forest,
                    "rock": flags.bare_rock || flags.scree || flags.glacier,
                    "shore": shore, "sun": sun, "azimuth": gpu.lighting.azimuth_deg,
                    "wind": weather.map_or(0., |w| w.wind_kmh()),
                    "rain": if weather.is_some_and(|w| w.snowing) { 0. } else { scene.rain },
                    "snow": scene.snow,
                });
                if let Some(a) = active.filter(|_| adventure && playing) {
                    audio["cable"] = a.journey.on_sacs().into();
                    if let Some(foot) = stride.map(usize::from) {
                        audio["slopeDeg"] = self.trail.slope.into();
                        audio["splash"] = (a.wet_step == Some(foot)).into();
                        audio["poleWater"] = (a.poles.water == Some(foot)).into();
                        audio["grip"] = a.climbing_step.into();
                    }
                }
                audio
            });
            publish(
                &serde_json::json!({
                    "water":water, "landscape":landscape,
                    "sources":sources, "records":if self.dawn.is_some() { &records[..0] } else { &records[..] },
                    "save":save.then_some([f.pop.time,bear.x as f64,bear.y as f64]),
                    // Hear the night without advancing sightings or the field guide.
                    "active":playing || (adventure && night.is_some()) || wake_seconds.is_some() || departure.is_some() || (adventure && self.dawn.as_ref().is_some_and(|d| !d.paused))
                })
                .to_string(),
            );
        }
        gpu.set_fauna(&mut f.batches);
        if self.trail.adventure.is_some() {
            for event in records {
                if let Some(idx) = event["kind"].as_u64() {
                    self.adventure_observe(idx as usize);
                }
            }
        }
    }
}
