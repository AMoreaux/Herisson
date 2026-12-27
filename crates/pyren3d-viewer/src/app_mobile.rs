//! Touch cameras for exploration, solo runs and live races.
use super::{App, Camera, CameraMode, Vec3};
use pyren3d_terrain::trail_mode::keys::SubMode;
use serde_json::Value;

pub(super) struct MobileMap {
    centre: Option<[f32; 2]>,
    pub(super) heading: f32,
    tilt: f32,
    distance: f32,
    look: [f32; 2],
    drone_zoom: f32,
    pub(super) drone_bearing: crate::adventure_camera::DroneBearing,
}

impl Default for MobileMap {
    fn default() -> Self {
        Self {
            centre: None,
            heading: 0.,
            tilt: 60.,
            distance: 125.,
            look: [0.; 2],
            drone_zoom: 1.,
            drone_bearing: Default::default(),
        }
    }
}

impl MobileMap {
    pub(super) fn show_expedition(&mut self, centre: [f32; 2], distance: f32) {
        self.aerial();
        self.centre = Some(centre);
        self.distance = distance;
    }

    pub(super) fn aerial(&mut self) {
        self.heading = 0.;
        self.tilt = crate::adventure_camera::AERIAL_TILT;
        self.distance = crate::adventure_camera::AERIAL_HEIGHT / self.tilt.to_radians().sin();
    }

    pub(super) fn drone_orbit(&self) -> (f32, f32, f32) {
        (self.look[0], self.look[1], self.drone_zoom)
    }

    pub(super) fn recenter(&mut self) {
        self.drone_bearing = Default::default();
        self.centre = None;
        self.look = [0.; 2];
        self.drone_zoom = 1.;
    }
}

impl App {
    pub(super) fn touch_map(&mut self, v: &Value) {
        if v["scale"].is_number() || v["dx"].is_number() || v["reset"] == true {
            self.nav.details.interrupt();
        }
        let number = |key: &str| v[key].as_f64().unwrap_or_default() as f32;
        if self.mode == CameraMode::Trail
            && self.race.is_none()
            && self.trail.adventure.is_some()
            && self.nav.view == super::app_navigation::View::Chase
            && self.trail.eye_pitch.is_none()
        {
            if v["tap"] == true {
                self.trail_click(number("x"), number("y"));
            } else if v["reset"] == true {
                self.nav_select("chase");
            } else if v["scale"].is_number() {
                let camera = &mut self.trail.camera;
                camera.distance = pyren3d_terrain::trail_mode::camera::clamp_distance(
                    camera.distance / f64::from(number("scale").clamp(0.5, 2.)),
                );
                camera.orbit(-f64::from(number("rotation")), 0.);
            } else {
                self.trail_orbit(-number("dx") * 0.28, -number("dy") * 0.2);
            }
            return;
        }
        let aerial = self.trail.adventure.is_some() && self.nav.overview();
        let auto = (aerial && self.mobile.as_ref().is_some_and(|v| v.centre.is_none()))
            .then(|| self.aerial_frame(MOBILE_FOV));
        let Some(view) = &mut self.mobile else { return };
        let (runner, eyes, drone) = if let Some(scene) = &self.race {
            let Some(rider) = scene.riders.first() else {
                return;
            };
            if !scene.overview && !scene.eyes && !scene.drone {
                return;
            }
            ([rider.x, rider.z], scene.eyes, scene.drone)
        } else {
            let eyes = self.trail.eye_pitch.is_some();
            let drone = self.nav.view == super::app_navigation::View::Drone;
            if self.mode != CameraMode::Trail || (!eyes && !drone && !self.nav.overview()) {
                return;
            }
            let [x, _, z] = self.trail.feet;
            ([x as f32, z as f32], eyes, drone)
        };
        if v["tap"] == true {
            if self.race.is_none() && self.trail.sub == SubMode::FreeRun {
                self.trail_click(number("x"), number("y"));
            }
            return;
        }
        if let Some((centre, distance)) = auto {
            view.centre = Some(centre);
            view.distance = distance;
        }
        if v["reset"] == true {
            view.recenter();
            if aerial {
                view.aerial();
            }
        } else if drone && v["scale"].is_number() {
            view.drone_zoom = (view.drone_zoom / number("scale").clamp(0.5, 2.)).clamp(0.4, 3.);
            view.look[0] = (view.look[0] - number("rotation")).rem_euclid(360.);
        } else if eyes || drone {
            // Looking around must never steer the runner or change a GPS route.
            if v["dx"].is_number() {
                view.look[0] = (view.look[0] - number("dx") * 0.28).rem_euclid(360.);
                let pitch = view.look[1] + number("dy") * 0.2;
                view.look[1] = if drone {
                    pitch.clamp(-40., 22.)
                } else {
                    pitch.clamp(-58., 58.)
                };
            }
            return;
        } else if v["scale"].is_number() {
            view.distance = (view.distance / number("scale").clamp(0.5, 2.)).clamp(18., 3200.);
            view.heading = (view.heading - number("rotation")).rem_euclid(360.);
            view.tilt = (view.tilt - number("dy") * 0.22).clamp(
                32.,
                if aerial {
                    crate::adventure_camera::MAX_TILT
                } else {
                    82.
                },
            );
        } else {
            // Convert CSS pixels at the focal plane to local east/north metres.
            let metres = 2. * view.distance * (MOBILE_FOV / 2.).to_radians().tan()
                / self.canvas.client_height().max(1) as f32;
            let right = -number("dx") * metres;
            let forward = number("dy") * metres / view.tilt.to_radians().sin();
            let (s, c) = view.heading.to_radians().sin_cos();
            let [x, z] = view.centre.unwrap_or(runner);
            view.centre = Some([x + c * right + s * forward, z - s * right + c * forward]);
        }
        if self.race.is_none() {
            self.nav.following = !eyes && view.centre.is_none();
        }
    }

    pub(super) fn mobile_eyes(&self, position: Vec3, heading: f32) -> Camera {
        let [yaw, pitch] = self.mobile.as_ref().expect("touch camera").look;
        Camera {
            position,
            heading_deg: (heading + yaw).rem_euclid(360.),
            pitch_deg: pitch - 9.,
            fov_y_deg: super::GROUND_FOV_DEG,
        }
    }

    pub(super) fn mobile_camera(&self, x: f32, z: f32) -> Camera {
        let view = self.mobile.as_ref().expect("touch camera");
        let aerial = self.trail.adventure.is_some() && self.nav.overview();
        let auto = aerial && view.centre.is_none();
        let ([x, z], distance) = if auto {
            self.aerial_frame(MOBILE_FOV)
        } else {
            (view.centre.unwrap_or([x, z]), view.distance)
        };
        let [x, _, z] = self.in_extent([x as f64, 0., z as f64]);
        let (x, z) = (x as f32, z as f32);
        let target = Vec3::new(
            x,
            if auto {
                self.trail.feet[1] as f32
            } else {
                self.ground_at(x, z)
            },
            z,
        );
        let mut eye = target - crate::project::camera_forward(view.heading, -view.tilt) * distance;
        // A ridge between the camera and focus must not hide the runner.
        for i in 1..=8 {
            let t = i as f32 / 8.;
            let p = target.lerp(eye, t);
            eye.y = eye
                .y
                .max(target.y + (self.ground_at(p.x, p.z) + 0.4 - target.y) / t);
        }
        let run = (eye.x - target.x).hypot(eye.z - target.z);
        // Keep the focus above the expanded bottom sheet, without moving
        // the eye or changing the terrain point used for picking.
        let shift = if !aerial && self.canvas.has_attribute("data-sheet") {
            11.
        } else {
            0.
        };
        Camera {
            position: eye,
            heading_deg: view.heading,
            pitch_deg: ((target.y - eye.y).atan2(run).to_degrees() - shift).max(if aerial {
                -crate::adventure_camera::MAX_TILT
            } else {
                -88.
            }),
            fov_y_deg: MOBILE_FOV,
        }
    }
}

const MOBILE_FOV: f32 = 52.;
