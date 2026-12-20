use super::{App, Camera, Vec3};
use crate::parenthese::{ease, Journey, Story, ARRIVAL, END};

impl App {
    pub(super) fn dawn_control(
        &mut self,
        story: &str,
        command: &str,
        value: f64,
    ) -> Result<serde_json::Value, &'static str> {
        if matches!(command, "film-end" | "stop" | "leave") {
            if let Some((level, seconds)) = self.film_restore.take() {
                self.last_time = super::now_ms();
                self.fauna.next = 0.;
                self.set_relief_level(level);
                if let Some(d) = &mut self.dawn {
                    d.paused = true;
                    d.seek(seconds);
                }
            }
            if command == "film-end" {
                return Ok(serde_json::json!({}));
            }
        }
        if !self.contemplative_active() {
            return Err("Rejoins le mode Contemplatif.");
        }
        if matches!(command, "stop" | "leave") {
            if let Some(d) = self.dawn.take() {
                self.dawn_offset_ms =
                    (command == "stop").then(|| d.scene_ms() - js_sys::Date::now());
                self.trail.free.speed = 0.;
                self.trail_place_free();
                self.trail.camera.heading = self.trail.heading;
                self.trail.camera.yaw_offset = 0.;
                self.return_from_teleport();
            }
            return Ok(serde_json::json!({}));
        }
        if command == "prepare" && self.dawn.is_none() {
            if self.trail_state.failed {
                return Err("Sentiers indisponibles.");
            }
            if !self.trail_state.loaded {
                return Ok(serde_json::json!({"loading":true}));
            }
            let story = Story::from_id(story).ok_or("Récit inconnu.")?;
            let dawn =
                Journey::from_trails(story, &self.trail_state.trails, self.layout.projection)
                    .ok_or("Sentier indisponible.")?;
            self.stand_up();
            self.clear_guide();
            self.stop_walk();
            self.keys.clear();
            self.nav_select("orbit");
            let p = dawn.position(0.);
            self.trail.reset_runner(p.x, p.y, 95.);
            self.dawn_offset_ms = None;
            self.dawn = Some(dawn);
        }
        if command == "film-frame" && (self.film_restore.is_none() || self.page_hidden()) {
            return Err("Prérendu interrompu.");
        }
        let d = self.dawn.as_mut().ok_or("Parenthèse terminée.")?;
        match command {
            "film-begin" => {
                if self.mobile.is_some() || self.film_restore.is_some() || !d.paused {
                    return Err("Prérendu indisponible.");
                }
                self.film_restore = Some((self.relief.level, d.seconds()));
                d.seek(0.);
                d.detached = None;
                d.framing = [0.; 3];
                d.movement = 0;
                self.fauna.next = 0.;
                self.set_relief_level(crate::graphics::Quality::Ultra.level(self.relief.class));
                return Ok(serde_json::json!({}));
            }
            "film-frame" => {
                // A zero step refines the terrain without advancing the shot.
                d.paused = false;
                if !self.frame(self.last_time + value.clamp(0., 0.1) * 1000.) {
                    return Err("Image 4K indisponible.");
                }
                let d = self.dawn.as_ref().ok_or("Parenthèse terminée.")?;
                return Ok(serde_json::json!({
                    "time": d.seconds(), "tunnel": d.tunnel(), "pending": self.relief_in_flight()
                }));
            }
            "play" => {
                if d.time >= END {
                    d.time = 0.;
                    d.detached = None;
                    d.framing = [0.; 3];
                }
                d.paused = false;
            }
            "pause" => d.paused = true,
            "seek" => {
                d.detached = None;
                d.framing = [0.; 3];
                d.seek(value)
            }
            "fly" => {
                d.movement = value as u8;
                if d.movement != 0 && d.detached.is_none() {
                    d.detached = Some((
                        self.camera.position,
                        self.camera.heading_deg,
                        self.camera.pitch_deg,
                    ));
                    d.framing = [0.; 3];
                }
            }
            "orbit" => d.framing[0] += value,
            "tilt" => d.framing[1] = (d.framing[1] + value).clamp(-75., 75.),
            "zoom" => d.framing[2] = (d.framing[2] + value).clamp(-2., 3.),
            "reset" => {
                d.detached = None;
                d.movement = 0;
                d.framing = [0.; 3];
            }
            "prepare" | "status" => (),
            _ => return Err("Commande inconnue."),
        }
        Ok(
            serde_json::json!({"tunnel":d.tunnel(),"time":d.seconds(),"paused":d.paused,"duration":d.story.duration()}),
        )
    }

    pub(super) fn dawn_frame(&mut self, dt: f64) {
        let hidden = self.page_hidden();
        let Some(d) = &mut self.dawn else { return };
        if hidden {
            d.paused = true;
        }
        let chapter = d.chapter().0;
        let before = d.seconds();
        d.advance(dt);
        if (d.story == Story::Crossing && chapter != d.chapter().0)
            || (d.story == Story::Dream
                && before < crate::parenthese::dream::RETURN
                && d.seconds() >= crate::parenthese::dream::RETURN)
        {
            d.detached = None;
            d.framing = [0.; 3];
        }
        if d.passage().is_some_and(|p| p.seconds.abs() <= 5.) {
            d.detached = None;
            d.framing = [0.; 3];
        }
        if let Some((pos, yaw, pitch)) = &mut d.detached {
            let axis = |bit: u8| {
                f32::from(d.movement & bit != 0) - f32::from(d.movement & (bit << 1) != 0)
            };
            let a = (*yaw + d.framing[0] as f32).to_radians();
            let b = (*pitch + d.framing[1] as f32).clamp(-85., 85.).to_radians();
            let forward = Vec3::new(a.sin() * b.cos(), b.sin(), a.cos() * b.cos());
            let right = Vec3::new(a.cos(), 0., -a.sin());
            let dir = forward * axis(1) + right * axis(4) + Vec3::Y * axis(16);
            *pos += dir.normalize_or_zero() * dt.min(0.1) as f32 * 24.;
        }
        let p = d.position(0.);
        let dir = d.position(2.) - d.position(-2.);
        let h = dir.x.atan2(dir.y).to_degrees();
        let heading = if matches!(d.story, Story::Crossing | Story::Dream) {
            h
        } else {
            h + ((d.story.bearing() - h + 180.).rem_euclid(360.) - 180.)
                * ease(d.time, ARRIVAL - 4., ARRIVAL + 4.)
        };
        let passage = d.passage().filter(|p| p.inside());
        let free = &mut self.trail.free;
        free.x = p.x;
        free.y = p.y;
        free.heading = heading;
        free.look_deg = heading;
        free.course_deg = heading;
        free.speed = if d.walking() {
            if d.story == Story::Crossing {
                crate::parenthese::crossing::SPEED
            } else {
                d.position(1.).distance(d.position(-1.)) * 1.22
            }
        } else {
            0.
        };
        self.trail_place_free();
        // Keep free exploration on the real path. Only the shot and the
        // animated model follow the curved floor under the mountain.
        if let Some(portal) = passage {
            let (local, angle) = portal.runner();
            let pos = portal.anchor + local;
            let at = if portal.seconds.abs() < 2. {
                portal.mouth()
            } else {
                pos
            };
            let h = self.trail_ground_at(at.x, at.y);
            self.trail.feet = [pos.x, h, pos.y];
            self.trail.heading = angle.to_degrees();
        }
    }

    pub(super) fn dawn_camera(&mut self) {
        let Some(d) = &self.dawn else { return };
        if let Some((mut position, yaw, pitch)) = d.detached {
            position.y = position.y.max(self.ground_at(position.x, position.z) + 1.5);
            self.camera = Camera {
                position,
                heading_deg: yaw + d.framing[0] as f32,
                pitch_deg: (pitch + d.framing[1] as f32).clamp(-85., 85.),
                fov_y_deg: (55. * d.framing[2].exp() as f32).clamp(20., 95.),
            };
            self.dawn.as_mut().unwrap().detached = Some((position, yaw, pitch));
            return;
        }
        let t = d.time;
        let passage = d.passage();
        let anchor = d.camera_anchor();
        let (mut x, z) = (anchor.x as f32, anchor.y as f32);
        let h = self.trail_ground_at(anchor.x, anchor.y) as f32;
        if let Some(cave) = passage.filter(|p| p.inside()) {
            let eye = cave.anchor + cave.eye();
            let [rx, height, rz] = self.trail.feet;
            let dir = glam::DVec2::new(rx, rz) - eye;
            let ground = self.trail_ground_at(eye.x, eye.y);
            let floor = cave.mouth();
            let level = self.trail_ground_at(floor.x, floor.y);
            let outside = if cave.seconds < 0. {
                ease(-cave.seconds, 0.82, 1.3)
            } else {
                ease(cave.seconds, 2.7, 3.35)
            };
            let mut y = level + 1.55 + (height - level) * outside;
            // Keep the lens over the DEM on both ramps. Around the blind
            // bend the vaulted ceiling sets the limit instead.
            let clearance = (ground + 0.88 - y).max(0.);
            y += clearance.min(0.96) * ease(cave.seconds.abs(), 0.55, 1.45)
                + (clearance - 0.96).max(0.) * outside;
            let tilt = (height + 1.18 - y).atan2(dir.length()).to_degrees();
            self.camera = Camera {
                position: Vec3::new(eye.x as f32, y as f32, eye.y as f32),
                heading_deg: dir.x.atan2(dir.y).to_degrees() as f32,
                pitch_deg: tilt as f32,
                fov_y_deg: 55.,
            };
            self.gpu.vegetation.runner_fade[3] = 2.;
            return;
        }
        if d.story == Story::Dream {
            x += d.dream_target_east() as f32;
        }
        // A crown can reach the lens even with its trunk well below it.
        // Mark only guided shots, leaving the free camera and races alone.
        self.gpu.vegetation.runner_fade[3] = 2.;
        let reduced = super::app_map::reduced_motion();
        // Look back at the lit hut, turn south, then rise over the switchbacks.
        // The last shot descends to seated eye height before drawing away.
        let wide = ease(t, 110., 175.) - ease(t, 245., 307.);
        let climb = ease(t, 320., 396.) - ease(t, 461., 526.);
        let crossing = matches!(d.story, Story::Crossing | Story::Dream);
        let sit = if crossing {
            0.
        } else {
            ease(t, ARRIVAL, ARRIVAL + 12.)
        };
        let back = if crossing { 0. } else { ease(t, 652., 715.) };
        let (az, r, lift) = if reduced {
            (d.story.bearing(), 9. * (1. - sit), 5. * (1. - sit))
        } else {
            match d.story {
                Story::Dream => {
                    let [a, r, h, _] = d.dream_camera();
                    (a, r, h)
                }
                Story::Crossing => {
                    let [a, r, h, _] = d.flight();
                    (a, r, h)
                }
                Story::Wind => (
                    -45. + 50. * wide - 60. * climb + 62. * back,
                    (7. + 15. * wide + 6. * climb) * (1. - sit) + 24. * back,
                    (2. + 9. * wide + 6. * climb) * (1. - sit) + 15. * back,
                ),
                Story::Storm => (
                    345. - 55. * wide + 20. * climb - 52. * ease(t, 435., 548.),
                    (9. + 19. * wide + 5. * climb) * (1. - sit) + 28. * back,
                    (4. + 9. * wide + 3. * climb) * (1. - sit) + 17. * back,
                ),
                Story::Stars => (
                    165. + 46. * wide - 50. * climb + 15. * sit + 48. * back,
                    (10. + 9. * wide + 19. * climb) * (1. - sit) + 22. * back,
                    (6. + 12. * wide + 27. * climb) * (1. - sit) + 32. * back,
                ),
                Story::Lake => (
                    -45. + 48. * wide - 28. * climb + 69. * ease(t, 465., 548.),
                    (10. + 16. * wide + 8. * climb) * (1. - sit) + 10. * back,
                    (5. + 8. * wide + 12. * climb) * (1. - sit) + 18. * back,
                ),
                Story::Return => (
                    180. + 175. * ease(t, 4., 76.) - 45. * wide + 25. * climb
                        - 62. * ease(t, 470., 548.),
                    (9. + 14. * wide + 6. * climb) * (1. - sit) + 18. * back,
                    (5. + 28. * (ease(t, 3., 25.) - ease(t, 80., 110.)) + 17. * wide + 10. * climb)
                        * (1. - sit)
                        + 10. * back,
                ),
                Story::Dawn => (
                    288. - 115. * ease(t, 10., 62.) + 55. * wide - 37. * climb + 7. * sit,
                    (8. + 9. * wide + 13. * climb) * (1. - sit) + 38. * back,
                    (3.8 + 9. * wide + 27. * climb) * (1. - sit) + 48. * back,
                ),
            }
        };
        let mut az = az + d.framing[0];
        let mut lift = lift;
        let mut r = r;
        let follow = passage.map_or(0., |p| p.follow());
        if let Some(cave) = passage {
            let target = cave.runner().1.to_degrees();
            let reference = if reduced {
                d.story.bearing()
            } else {
                d.scene_bearing()
            };
            let bearing = reference + (target - reference + 180.).rem_euclid(360.) - 180.;
            az += (bearing - az) * follow;
            r += (3.55 - r) * follow;
            lift += (0.5 - lift) * follow;
        }
        let scale = (d.framing[2] * (1. - follow)).exp();
        let r = (r * scale).min(220.);
        let lift = (lift * scale).min(180.);
        let a = az.to_radians() as f32;
        let mut eye = Vec3::new(
            x - a.sin() * r as f32,
            h + 1.05 + lift as f32,
            z - a.cos() * r as f32,
        );
        // Keep the entire sight line clear where the path doubles back.
        for k in 1..=8 {
            let f = k as f32 / 8.;
            let ground = self.ground_at(x + (eye.x - x) * f, z + (eye.z - z) * f);
            eye.y = eye.y.max(h + 1.05 + (ground + 0.75 - h - 1.05) / f);
        }
        let sky = if reduced {
            0.
        } else {
            match d.story {
                Story::Dream => d.dream_camera()[3],
                Story::Crossing => d.flight()[3],
                Story::Wind => {
                    8. * (ease(t, 32., 72.) - ease(t, 90., 130.)) + 7. * climb + 12. * sit
                        - 17. * back
                }
                Story::Storm => {
                    29. * (1. - ease(t, 400., 510.))
                        + 40. * (ease(t, 567., 614.) - ease(t, 630., 700.))
                }
                Story::Stars => {
                    49. * wide + 57. * climb + 22. * (ease(t, 546., 591.) - ease(t, 615., 677.))
                }
                Story::Dawn => (ease(t, 10., 22.) - ease(t, 32., 49.)) * 53.,
                Story::Lake => -6. * sit - 14. * back,
                Story::Return => 14. * (1. - ease(t, 4., 22.)) + 54. * ease(t, 593., 707.),
            }
        };
        // Keep the hiker in the lower third on high passes. The line
        // towards the torso is steeper than the centre of the frame.
        let pitch = -(eye.y - h - 1.05).atan2(r as f32 + 3.).to_degrees();
        let horizon = if reduced || d.story == Story::Dream {
            0.
        } else {
            (-pitch - 17.).clamp(0., 10.)
        };
        self.camera = Camera {
            position: eye,
            heading_deg: az as f32,
            pitch_deg: ((d.framing[1] * (1. - follow)) as f32
                + ((pitch + horizon) * (1. - sit as f32) + (sky - sit * 2. - back * 7.) as f32)
                    * (1. - follow as f32)
                + (h + 1.18 - eye.y).atan2(r as f32).to_degrees() * follow as f32)
                .clamp(-85., 85.),
            fov_y_deg: 55.,
        };
    }
}
