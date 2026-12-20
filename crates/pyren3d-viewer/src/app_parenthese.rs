use super::{App, Camera, Vec3};
use crate::parenthese::{ease, Journey, Story, ARRIVAL, END};

impl App {
    pub(super) fn dawn_control(
        &mut self,
        story: &str,
        command: &str,
        value: f64,
    ) -> Result<serde_json::Value, &'static str> {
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
            let story = match story {
                "lac" => Story::Lake,
                "retour" => Story::Return,
                "aube" => Story::Dawn,
                _ => return Err("Récit inconnu."),
            };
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
        let d = self.dawn.as_mut().ok_or("Parenthèse terminée.")?;
        match command {
            "play" => {
                if d.time >= END {
                    d.time = 0.;
                }
                d.paused = false;
            }
            "pause" => d.paused = true,
            "seek" => d.time = value.clamp(0., END),
            "prepare" | "status" => (),
            _ => return Err("Commande inconnue."),
        }
        Ok(serde_json::json!({"time":d.time,"paused":d.paused,"duration":END}))
    }

    pub(super) fn dawn_frame(&mut self, dt: f64) {
        let hidden = self.page_hidden();
        let Some(d) = &mut self.dawn else { return };
        if hidden {
            d.paused = true;
        }
        d.advance(dt);
        let p = d.position(0.);
        let dir = d.position(2.) - d.position(-2.);
        let h = dir.x.atan2(dir.y).to_degrees();
        let heading = h
            + ((d.story.bearing() - h + 180.).rem_euclid(360.) - 180.)
                * ease(d.time, ARRIVAL - 4., ARRIVAL + 4.);
        let free = &mut self.trail.free;
        free.x = p.x;
        free.y = p.y;
        free.heading = heading;
        free.look_deg = heading;
        free.course_deg = heading;
        free.speed = if d.walking() {
            d.position(1.).distance(d.position(-1.)) * 1.22
        } else {
            0.
        };
        self.trail_place_free();
    }

    pub(super) fn dawn_camera(&mut self) {
        let Some(d) = &self.dawn else { return };
        let t = d.time;
        let [x, h, z] = self.trail.feet.map(|a| a as f32);
        let reduced = super::app_map::reduced_motion();
        // Look back at the lit hut, turn south, then rise over the switchbacks.
        // The last shot descends to seated eye height before drawing away.
        let wide = ease(t, 110., 175.) - ease(t, 245., 307.);
        let climb = ease(t, 320., 396.) - ease(t, 461., 526.);
        let sit = ease(t, ARRIVAL, ARRIVAL + 12.);
        let back = ease(t, 652., 715.);
        let (az, r, lift) = if reduced {
            (d.story.bearing(), 9. * (1. - sit), 5. * (1. - sit))
        } else {
            match d.story {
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
                Story::Dawn => (ease(t, 10., 22.) - ease(t, 32., 49.)) * 53.,
                Story::Lake => -6. * sit - 14. * back,
                Story::Return => 14. * (1. - ease(t, 4., 22.)) + 54. * ease(t, 593., 707.),
            }
        };
        let pitch = -(eye.y - h - 1.05).atan2(r as f32 + 3.).to_degrees();
        self.camera = Camera {
            position: eye,
            heading_deg: az as f32,
            pitch_deg: pitch * (1. - sit as f32) + (sky - sit * 2. - back * 7.) as f32,
            fov_y_deg: 55.,
        };
    }
}
