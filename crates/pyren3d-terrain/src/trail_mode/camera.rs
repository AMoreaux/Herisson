//! Chase camera of the Trail: behind and above the runner, aimed at the
//! torso, critically damped (0.35 s in position, 0.6 s in heading), orbit
//! with the mouse (pitch −10°…60°), distance 3–15 m, recentred behind the
//! runner, kept 1.2 m above the DEM and raised on an arc when the relief
//! hides the torso.
//!
//! Positions are `[east, up, north]` metres; headings follow the viewer
//! (0° north, 90° east).

use super::spec::*;
use super::speed::{delta_deg, wrap_deg};

/// Critically damped approach (`SmoothDamp`): `velocity` is the state.
pub fn smooth_damp(current: f64, target: f64, velocity: &mut f64, smooth_s: f64, dt: f64) -> f64 {
    let omega = 2.0 / smooth_s.max(1e-4);
    let x = omega * dt.max(0.0);
    let decay = 1.0 / (1.0 + x + 0.48 * x * x + 0.235 * x * x * x);
    let change = current - target;
    let temp = (*velocity + omega * change) * dt;
    *velocity = (*velocity - omega * temp) * decay;
    target + (change + temp) * decay
}

/// Same, on an angle in degrees (shortest way).
pub fn smooth_damp_deg(
    current: f64,
    target: f64,
    velocity: &mut f64,
    smooth_s: f64,
    dt: f64,
) -> f64 {
    let goal = current + delta_deg(current, target);
    wrap_deg(smooth_damp(current, goal, velocity, smooth_s, dt))
}

pub fn clamp_distance(d: f64) -> f64 {
    if d.is_finite() {
        d.clamp(CAMERA_MIN_M, CAMERA_MAX_M)
    } else {
        CAMERA_MIN_M
    }
}

pub fn clamp_pitch(p: f64) -> f64 {
    if p.is_finite() {
        p.clamp(PITCH_MIN_DEG, PITCH_MAX_DEG)
    } else {
        0.0
    }
}

/// Wheel or + / −: `steps` > 0 zooms in (closer).
pub fn zoom(distance: f64, steps: f64) -> f64 {
    clamp_distance(distance / ZOOM_STEP.powf(steps))
}

/// Default orbit of a sub-mode: (pitch deg, distance m) from the spec's
/// « m behind, m above the feet » with the aim at 1.3 m.
pub fn default_orbit(replay: bool) -> (f64, f64) {
    let (back, up) = if replay {
        (CHASE_REPLAY_BACK_M, CHASE_REPLAY_UP_M)
    } else {
        (CHASE_FREE_BACK_M, CHASE_FREE_UP_M)
    };
    let rise = up - AIM_HEIGHT_M;
    (rise.atan2(back).to_degrees(), back.hypot(rise))
}

/// Eye of an orbit around `aim`.
pub fn orbit_eye(aim: [f64; 3], heading_deg: f64, pitch_deg: f64, distance: f64) -> [f64; 3] {
    let h = heading_deg.to_radians();
    let p = pitch_deg.to_radians();
    let back = distance * p.cos();
    [
        aim[0] - h.sin() * back,
        aim[1] + distance * p.sin(),
        aim[2] - h.cos() * back,
    ]
}

/// Heading and pitch (degrees, viewer convention) looking from `eye` at `aim`.
pub fn look_at(eye: [f64; 3], aim: [f64; 3]) -> (f64, f64) {
    let (dx, dy, dz) = (aim[0] - eye[0], aim[1] - eye[1], aim[2] - eye[2]);
    let flat = dx.hypot(dz).max(1e-6);
    (
        wrap_deg(dx.atan2(dz).to_degrees()),
        dy.atan2(flat).to_degrees(),
    )
}

/// Whether the DEM hides `aim` from `eye` (samples every metre).
pub fn hidden(eye: [f64; 3], aim: [f64; 3], sample: &impl Fn(f64, f64) -> Option<f32>) -> bool {
    let run = (aim[0] - eye[0]).hypot(aim[2] - eye[2]);
    let n = (run.ceil() as usize).clamp(2, 64);
    (1..n).any(|i| {
        let u = i as f64 / n as f64;
        let x = eye[0] + (aim[0] - eye[0]) * u;
        let z = eye[2] + (aim[2] - eye[2]) * u;
        let y = eye[1] + (aim[1] - eye[1]) * u;
        sample(x, z).is_some_and(|g| f64::from(g) > y - 0.05)
    })
}

/// Pitch raised on the orbit arc until the torso is in sight and
/// the eye is 1.2 m above the DEM, up to 60°.
pub fn clear_pitch(
    aim: [f64; 3],
    heading_deg: f64,
    pitch_deg: f64,
    distance: f64,
    sample: &impl Fn(f64, f64) -> Option<f32>,
) -> f64 {
    let clear = |pitch| {
        let eye = orbit_eye(aim, heading_deg, pitch, distance);
        let ground = sample(eye[0], eye[2]).map_or(f64::NEG_INFINITY, f64::from);
        eye[1] >= ground + CAMERA_CLEARANCE_M && !hidden(eye, aim, sample)
    };
    let mut pitch = clamp_pitch(pitch_deg);
    if clear(pitch) {
        return pitch;
    }
    // Find the first clear interval, then refine only that interval. Returning
    // the whole 2° step makes the damped orbit bounce on a constant slope.
    while pitch < PITCH_MAX_DEG {
        let mut blocked = pitch;
        pitch = (pitch + 2.0).min(PITCH_MAX_DEG);
        if clear(pitch) {
            while pitch - blocked > 0.005 {
                let mid = (blocked + pitch) / 2.;
                if clear(mid) {
                    pitch = mid;
                } else {
                    blocked = mid;
                }
            }
            break;
        }
    }
    pitch
}

/// The Trail camera state.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ChaseCamera {
    /// Orbit offset from « behind the runner », degrees.
    pub yaw_offset: f64,
    /// Pitch chosen by the user (the arc may raise the effective one).
    pub pitch: f64,
    pub distance: f64,
    /// Damped heading the camera sits behind.
    pub heading: f64,
    heading_velocity: f64,
    pub eye: [f64; 3],
    offset: [f64; 3],
    velocity: [f64; 3],
    /// Seconds since the last mouse action.
    pub idle_s: f64,
    initialised: bool,
    ridge_lift: f64,
    downhill_focus: Option<[f64; 3]>,
}

impl ChaseCamera {
    pub fn new(replay: bool, distance: Option<f64>) -> Self {
        let (pitch, d) = default_orbit(replay);
        Self {
            yaw_offset: 0.0,
            pitch,
            distance: clamp_distance(distance.unwrap_or(d)),
            heading: 0.0,
            heading_velocity: 0.0,
            eye: [0.0; 3],
            offset: [0.0; 3],
            velocity: [0.0; 3],
            idle_s: f64::INFINITY,
            initialised: false,
            ridge_lift: 0.,
            downhill_focus: None,
        }
    }

    /// Mouse drag: orbit (yaw free, pitch −10°…60°).
    pub fn orbit(&mut self, yaw_deg: f64, pitch_deg: f64) {
        self.yaw_offset = delta_deg(0.0, self.yaw_offset + yaw_deg);
        self.pitch = clamp_pitch(self.pitch + pitch_deg);
        self.idle_s = 0.0;
    }

    pub fn zoom(&mut self, steps: f64) {
        self.distance = zoom(self.distance, steps);
        self.idle_s = 0.0;
    }

    /// N: north-up (the camera looks north), recentring resumes after.
    pub fn north(&mut self, runner_heading: f64) {
        self.yaw_offset = delta_deg(0.0, -runner_heading);
        self.heading = runner_heading;
        self.idle_s = 0.0;
    }

    /// Recentres at once (a click off the track in Rejeu).
    pub fn recentre(&mut self) {
        self.idle_s = RECENTER_REPLAY_IDLE_S;
    }

    /// The eye this camera wants for the runner, without damping.
    pub fn target_eye(
        &self,
        feet: [f64; 3],
        heading: f64,
        sample: &impl Fn(f64, f64) -> Option<f32>,
    ) -> [f64; 3] {
        let aim = [feet[0], feet[1] + AIM_HEIGHT_M, feet[2]];
        let h = heading + self.yaw_offset;
        let pitch = clear_pitch(aim, h, self.pitch, self.distance, sample);
        orbit_eye(aim, h, pitch, self.distance)
    }

    /// One frame: recentring, damping, ground guard. Returns the eye and its
    /// (heading, pitch) toward the torso.
    #[allow(clippy::too_many_arguments)]
    pub fn update(
        &mut self,
        feet: [f64; 3],
        runner_heading: f64,
        recentre: Recentre,
        reduced_motion: bool,
        dt: f64,
        sample: &impl Fn(f64, f64) -> Option<f32>,
    ) -> ([f64; 3], f64, f64) {
        // Smooth short drops in the chase pivot, before the terrain clearance
        // test. Horizontal steering and the actual runner remain instantaneous.
        // Never carry a delay into an orbit, camera cut or manual drag.
        let mut feet = feet;
        let previous = self.downhill_focus.take();
        if let Recentre::Manual {
            speed,
            grade_deg,
            dragging: false,
        } = recentre
        {
            if !reduced_motion && speed > 0. && grade_deg < 0. {
                if let Some([x, y, z]) = previous {
                    if (feet[0] - x).hypot(feet[2] - z) < 2. && (feet[1] - y).abs() < 1. {
                        let amount = (speed / 1.5).min(1.) * (-grade_deg / 12.).min(1.);
                        let decay = (-dt.max(0.) / (0.12 * amount).max(0.001)).exp();
                        feet[1] += ((y - feet[1]) * decay).clamp(-0.18, 0.18);
                    }
                }
                self.downhill_focus = Some(feet);
            }
        }
        let slow = if reduced_motion { 2.0 } else { 1.0 };
        self.idle_s += dt;
        match recentre {
            Recentre::Replay if self.idle_s >= RECENTER_REPLAY_IDLE_S => {
                self.yaw_offset *= (-dt * 3.0 / (RECENTER_FREE_S * slow)).exp();
            }
            Recentre::Manual { dragging: true, .. } => self.idle_s = 0.,
            Recentre::Manual { speed, .. } if speed > 0. && self.idle_s >= 2. => {
                self.yaw_offset *= (-dt * 3.0 / (RECENTER_FREE_S * slow)).exp();
            }
            _ => {}
        }
        if recentre == Recentre::Orbit {
            // The bearing belongs to the player. A bend only moves the pivot.
            self.heading_velocity = 0.;
        } else if !self.initialised {
            self.heading = runner_heading;
        } else if matches!(recentre, Recentre::Manual { .. }) {
            // Shortest arc, without angular momentum after a change of mind.
            let k = 1. - (-dt / (0.18 * slow)).exp();
            self.heading = wrap_deg(self.heading + delta_deg(self.heading, runner_heading) * k);
            self.heading_velocity = 0.;
        } else {
            self.heading = smooth_damp_deg(
                self.heading,
                runner_heading,
                &mut self.heading_velocity,
                DAMP_HEADING_S * slow,
                dt,
            );
        }
        if recentre == Recentre::Orbit {
            self.eye = self.target_eye(feet, self.heading, sample);
            self.offset = [0, 1, 2].map(|i| self.eye[i] - feet[i]);
            self.velocity = [0.; 3];
            self.initialised = true;
        } else if let Recentre::Manual {
            speed, grade_deg, ..
        } = recentre
        {
            // Smooth the orbit in polar coordinates. Interpolating the eye
            // in a hairpin would cut across the runner and collapse the zoom.
            let aim = [feet[0], feet[1] + AIM_HEIGHT_M, feet[2]];
            let h = self.heading + self.yaw_offset;
            let mut radius = self.distance;
            let mut pitch = self.pitch;
            if !reduced_motion {
                radius = clamp_distance(radius + 0.8 * (speed / 5.).clamp(0., 1.));
                pitch = clamp_pitch(pitch - 0.32 * grade_deg.clamp(-20., 20.));
            }
            if self.initialised {
                let [x, y, z] = self.offset;
                let rise = y - AIM_HEIGHT_M;
                let back = x.hypot(z);
                let k = 1. - (-dt / 0.30).exp();
                radius = radius * k + back.hypot(rise) * (1. - k);
                pitch = pitch * k + rise.atan2(back).to_degrees() * (1. - k);
            }
            let pitch = clear_pitch(aim, h, pitch, radius, sample);
            self.eye = orbit_eye(aim, h, pitch, radius);
            self.offset = [0, 1, 2].map(|i| self.eye[i] - feet[i]);
            self.velocity = [0.; 3];
            self.initialised = true;
        } else {
            // The position is damped in the runner's frame (the offset from the
            // feet), so a fast replay does not leave the runner behind.
            let target = self.target_eye(feet, self.heading, sample);
            if !self.initialised {
                self.eye = target;
                self.offset = [0, 1, 2].map(|i| target[i] - feet[i]);
                self.initialised = true;
            } else {
                for axis in 0..3 {
                    self.offset[axis] = smooth_damp(
                        self.offset[axis],
                        target[axis] - feet[axis],
                        &mut self.velocity[axis],
                        DAMP_POSITION_S * slow,
                        dt,
                    );
                    self.eye[axis] = feet[axis] + self.offset[axis];
                }
            }
        }
        if let Some(g) = sample(self.eye[0], self.eye[2]) {
            self.eye[1] = self.eye[1].max(f64::from(g) + CAMERA_CLEARANCE_M);
        }
        let aim = [feet[0], feet[1] + AIM_HEIGHT_M, feet[2]];
        // Measure the lower of the two lateral drops, so a single
        // mountainside never triggers a rise. Yield to recent manual input.
        // Keep the stored zoom and damping state independent of the lift.
        let mut eye = self.eye;
        if reduced_motion {
            self.ridge_lift = 0.;
        } else {
            let mut exposure = 0_f64;
            if self.idle_s > 2. && feet[1] > 1800. {
                let (s, c) = runner_heading.to_radians().sin_cos();
                for radius in [7., 18.] {
                    let flank = |sign: f64| {
                        sample(feet[0] + sign * radius * c, feet[2] - sign * radius * s)
                    };
                    if let (Some(left), Some(right)) = (flank(-1.), flank(1.)) {
                        let drop = feet[1] - f64::from(left.max(right));
                        exposure = exposure.max((drop / radius - 0.30) / 0.56);
                    }
                }
            }
            let target = exposure.min(1.) * 4.4;
            let tau = if target > self.ridge_lift { 0.85 } else { 1.35 };
            self.ridge_lift += (target - self.ridge_lift) * (1. - (-dt / tau).exp());
            eye[1] += self.ridge_lift;
            // Keep the skyline in frame as we rise. Trace the extended
            // sightline so looking downhill never puts the eye inside rock.
            if self.ridge_lift > 0.01 {
                let back = (eye[0] - aim[0]).hypot(eye[2] - aim[2]).max(0.01);
                let scale = 1. + 1.18 * self.ridge_lift / back;
                let (dx, dz) = ((eye[0] - aim[0]) * scale, (eye[2] - aim[2]) * scale);
                eye[0] = aim[0] + dx;
                eye[2] = aim[2] + dz;
                for i in 1..=6 {
                    let t = f64::from(i) / 6.;
                    if let Some(y) = sample(aim[0] + t * dx, aim[2] + t * dz) {
                        let clearance = if i == 6 { CAMERA_CLEARANCE_M } else { 0.25 };
                        eye[1] = eye[1].max(aim[1] + (f64::from(y) + clearance - aim[1]) / t);
                    }
                }
            }
        }
        let (h, p) = look_at(eye, aim);
        (eye, h, p)
    }

    /// Jumps to the target (after a seek): no damping lag.
    pub fn snap(&mut self) {
        self.initialised = false;
        self.ridge_lift = 0.;
        self.downhill_focus = None;
        self.heading_velocity = 0.;
        self.velocity = [0.; 3];
    }
}

/// Which recentring rule applies this frame.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Recentre {
    /// Follow the runner's position without inheriting their rotation.
    Orbit,
    /// Rejeu playing: after 3 s without mouse action.
    Replay,
    /// Manual steering, with a pause after looking around.
    Manual {
        speed: f64,
        grade_deg: f64,
        dragging: bool,
    },
    /// Paused, standing, or going backward: never.
    None,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ridge_pullback_clears_the_approach_and_keeps_the_runner_centred() {
        let mut cam = ChaseCamera::new(false, Some(4.));
        let ground = |x: f64, z: f64| Some((3200. - x.abs() + (-z - 4.).max(0.) * 1.25) as f32);
        let (eye, heading, pitch) =
            cam.update([0., 3200., 0.], 0., Recentre::Orbit, false, 4., &ground);
        assert!(eye[2] < -8.);
        assert!(eye[1] >= f64::from(ground(eye[0], eye[2]).unwrap()) + CAMERA_CLEARANCE_M);
        assert_eq!(
            (heading, pitch),
            look_at(eye, [0., 3200. + AIM_HEIGHT_M, 0.])
        );
    }

    #[test]
    fn ridge_rises_in_both_directions_and_settles_without_changing_zoom() {
        for heading in [0., 180.] {
            let mut cam = ChaseCamera::new(false, None);
            cam.heading = heading;
            let zoom = cam.distance;
            let mut frame = |reduced: bool, both: bool| {
                cam.update(
                    [0., 3200., 0.],
                    heading,
                    Recentre::Orbit,
                    reduced,
                    1. / 30.,
                    &|x, _| Some(3200. - if both || x > 0. { x.abs() as f32 } else { 0. }),
                )
                .0[1]
            };
            let base = frame(false, false);
            let first = frame(false, true);
            assert!(first > base && first < base + 0.25);
            for _ in 0..100 {
                frame(false, true);
            }
            assert!(frame(false, true) > base + 4.);
            for _ in 0..210 {
                frame(false, false);
            }
            assert!((frame(false, false) - base).abs() < 0.04);
            assert!((frame(true, true) - base).abs() < 0.001);
            assert_eq!(cam.distance, zoom);
        }
    }

    #[test]
    fn orbit_preserves_world_bearing_when_runner_turns_or_stops() {
        let mut camera = ChaseCamera::new(false, Some(7.));
        camera.heading = 45.;
        camera.orbit(75., 5.);
        for (x, facing) in [(0., 0.), (1., 180.), (4., 270.), (4., 90.)] {
            let (eye, heading, _) =
                camera.update([x, 0., 0.], facing, Recentre::Orbit, false, 4., &|_, _| {
                    Some(0.)
                });
            assert!((heading - 120.).abs() < 1e-6);
            assert!(eye[1] >= CAMERA_CLEARANCE_M);
        }
    }

    #[test]
    fn manual_orbit_keeps_distance_in_a_hairpin_and_waits_after_drag() {
        let mut c = ChaseCamera::new(false, Some(5.));
        let feet = [0., 1000., 0.];
        let mode = Recentre::Manual {
            speed: 5.,
            grade_deg: -10.,
            dragging: false,
        };
        c.orbit(50., 0.);
        c.update(feet, 0., mode, false, 0., &flat);
        for i in 0..300 {
            let ([x, y, z], _, pitch) = c.update(feet, 179., mode, false, 1. / 60., &flat);
            assert!((x.hypot(z).hypot(y - 1000. - AIM_HEIGHT_M) - 5.8).abs() < 1e-6);
            assert!(pitch < -c.pitch - 3.);
            if i < 115 {
                assert_eq!(c.yaw_offset, 50.);
            }
        }
        assert!(c.yaw_offset.abs() < 1.);
        assert_eq!(c.distance, 5.);
        c.snap();
        let (_, _, pitch) = c.update(feet, 0., mode, true, 0., &flat);
        assert!((pitch + c.pitch).abs() < 1e-6);
    }

    #[test]
    fn downhill_chase_filters_steps_without_lagging_steering_or_cutting_the_ground() {
        let mut camera = ChaseCamera::new(false, Some(6.));
        let chase = Recentre::Manual {
            speed: 3.,
            grade_deg: -17.,
            dragging: false,
        };
        let terrain = |_: f64, z: f64| Some((1000. - z * 0.3) as f32);
        for hz in [30., 60., 120.] {
            camera.snap();
            let mut last = 1000.;
            for i in 0..120 {
                let z = 3. * f64::from(i) / hz;
                let y = 1000. - z * 0.3 + if i % 2 == 0 { 0.06 } else { -0.06 };
                let (eye, _, pitch) =
                    camera.update([0., y, z], 0., chase, false, 1. / hz, &terrain);
                assert!(eye[1] >= f64::from(terrain(eye[0], eye[2]).unwrap()) + CAMERA_CLEARANCE_M);
                let focus = eye[1] + (z - eye[2]) * pitch.to_radians().tan() - AIM_HEIGHT_M;
                assert!((focus - y).abs() <= 0.181);
                if i > 0 {
                    assert!((focus - last).abs() < 0.06);
                }
                last = focus;
            }
        }
        let feet = [0., 997., 10.];
        let (eye, heading, pitch) = camera.update(feet, 0., chase, true, 0.01, &terrain);
        assert_eq!(
            (heading, pitch),
            look_at(eye, [0., feet[1] + AIM_HEIGHT_M, feet[2]])
        );
        assert!(camera.downhill_focus.is_none());
        camera.update(feet, 0., chase, false, 0.01, &terrain);
        camera.snap();
        assert!(camera.downhill_focus.is_none());
    }

    fn flat(_x: f64, _y: f64) -> Option<f32> {
        Some(1_000.0)
    }

    #[test]
    fn default_orbits_match_the_spec() {
        let (p, d) = default_orbit(true);
        let eye = orbit_eye([0.0, 1_001.3, 0.0], 0.0, p, d);
        assert!((eye[2] + 7.0).abs() < 1e-9 && (eye[1] - 1_002.2).abs() < 1e-9);
        let (p, d) = default_orbit(false);
        let eye = orbit_eye([0.0, 1.3, 0.0], 90.0, p, d);
        assert!((eye[0] + 5.5).abs() < 1e-9 && (eye[1] - 2.0).abs() < 1e-9);
        let (h, pitch) = look_at(eye, [0.0, 1.3, 0.0]);
        assert!((h - 90.0).abs() < 1e-9 && pitch < 0.0);
    }

    #[test]
    fn distance_and_pitch_are_clamped() {
        assert_eq!(clamp_distance(1.0), 3.0);
        assert_eq!(clamp_distance(40.0), 15.0);
        assert_eq!(zoom(15.0, -3.0), 15.0);
        assert!(zoom(7.0, 1.0) < 7.0);
        assert_eq!(clamp_pitch(-30.0), -10.0);
        assert_eq!(clamp_pitch(80.0), 60.0);
        let mut c = ChaseCamera::new(true, Some(50.0));
        assert_eq!(c.distance, 15.0);
        c.orbit(400.0, 100.0);
        assert!((c.yaw_offset - 40.0).abs() < 1e-9);
        assert_eq!(c.pitch, 60.0);
    }

    #[test]
    fn damping_is_critical_and_settles() {
        // A step of 1: no overshoot, ~reached after 4 smooth times.
        let mut v = 0.0;
        let mut x = 0.0;
        let mut max = 0.0f64;
        for _ in 0..(60.0 * 0.35 * 4.0) as usize {
            x = smooth_damp(x, 1.0, &mut v, 0.35, 1.0 / 60.0);
            max = max.max(x);
        }
        assert!(max <= 1.0 + 1e-9);
        assert!(x > 0.95, "{x}");
        // Half way well before one smooth time is over.
        let (mut v, mut y) = (0.0, 0.0);
        for _ in 0..(60.0 * 0.35) as usize {
            y = smooth_damp(y, 1.0, &mut v, 0.35, 1.0 / 60.0);
        }
        assert!(y > 0.5 && y < 0.9, "{y}");
        let mut hv = 0.0;
        let h = smooth_damp_deg(350.0, 10.0, &mut hv, 0.6, 10.0);
        assert!((delta_deg(h, 10.0)).abs() < 0.1, "{h}");
    }

    #[test]
    fn camera_stays_above_ground_and_rises_to_see_the_torso() {
        // A wall 3 m behind the runner, 6 m high.
        let wall = |_x: f64, y: f64| Some(if y < -3.0 { 1_006.0f32 } else { 1_000.0 });
        let aim = [0.0, 1_001.3, 0.0];
        let p = clear_pitch(aim, 0.0, 7.0, 7.0, &wall);
        let eye = orbit_eye(aim, 0.0, p, 7.0);
        assert!(p > 7.0);
        assert!(!hidden(eye, aim, &wall));
        assert!(eye[1] >= 1_006.0 + 1.2);
        let mut c = ChaseCamera::new(false, None);
        let (eye, _, _) = c.update(
            [0.0, 1_000.0, 0.0],
            0.0,
            Recentre::None,
            false,
            0.016,
            &flat,
        );
        assert!(eye[1] >= 1_001.2);
    }

    #[test]
    fn manual_camera_stays_put_on_a_slope() {
        let mut camera = ChaseCamera::new(false, None);
        let mode = Recentre::Manual {
            speed: 0.,
            grade_deg: 0.,
            dragging: false,
        };
        let slope = |_: f64, z: f64| Some((1000. - 0.3 * z) as f32);
        let feet = [0., 1000., 0.];
        let (_, _, initial) = camera.update(feet, 0., mode, false, 0., &slope);
        for _ in 0..120 {
            let ([x, y, z], _, pitch) = camera.update(feet, 0., mode, false, 1. / 60., &slope);
            assert!(y >= f64::from(slope(x, z).unwrap()) + CAMERA_CLEARANCE_M);
            assert!((pitch - initial).abs() < 0.01, "{initial} -> {pitch}");
        }
    }

    #[test]
    fn orbit_clears_a_gradual_rise_without_a_pitch_step() {
        let mut camera = ChaseCamera::new(false, None);
        let feet = [0., 1000., 0.];
        let mut previous = camera.pitch;
        for i in 0..=100 {
            let slope = |_: f64, z: f64| Some((1000. - (0.13 + i as f64 * 0.001) * z) as f32);
            let (_, _, pitch) = camera.update(feet, 0., Recentre::Orbit, false, 1. / 60., &slope);
            assert!((-pitch - previous).abs() < 0.1, "{previous} -> {}", -pitch);
            previous = -pitch;
        }
        assert!(previous > camera.pitch + 3.);
    }

    #[test]
    fn a_fast_runner_is_not_left_behind() {
        let mut c = ChaseCamera::new(true, None);
        let mut feet = [0.0, 1_000.0, 0.0];
        c.update(feet, 0.0, Recentre::None, false, 0.016, &flat);
        // 70 m/s northward (a 64× replay).
        for _ in 0..120 {
            feet[2] += 70.0 / 60.0;
            c.update(feet, 0.0, Recentre::None, false, 1.0 / 60.0, &flat);
        }
        let d = (c.eye[2] - feet[2]).hypot(c.eye[0] - feet[0]);
        assert!((d - 7.0).abs() < 0.1, "{d}");
    }

    #[test]
    fn recentring_rules() {
        let mut c = ChaseCamera::new(true, None);
        c.update(
            [0.0, 1_000.0, 0.0],
            0.0,
            Recentre::None,
            false,
            0.016,
            &flat,
        );
        c.orbit(90.0, 0.0);
        // Rejeu: nothing during the 3 s after the mouse, then back.
        for _ in 0..170 {
            c.update(
                [0.0, 1_000.0, 0.0],
                0.0,
                Recentre::Replay,
                false,
                1.0 / 60.0,
                &flat,
            );
        }
        assert!((c.yaw_offset - 90.0).abs() < 1e-9);
        for _ in 0..240 {
            c.update(
                [0.0, 1_000.0, 0.0],
                0.0,
                Recentre::Replay,
                false,
                1.0 / 60.0,
                &flat,
            );
        }
        assert!(c.yaw_offset.abs() < 5.0);
        // Paused: never.
        c.orbit(90.0, 0.0);
        let held = c.yaw_offset;
        for _ in 0..600 {
            c.update(
                [0.0, 1_000.0, 0.0],
                0.0,
                Recentre::None,
                false,
                1.0 / 60.0,
                &flat,
            );
        }
        assert!((c.yaw_offset - held).abs() < 1e-9);
        // Course libre: progressive over 1.5 s.
        for _ in 0..90 {
            c.update(
                [0.0, 1_000.0, 0.0],
                0.0,
                Recentre::Manual {
                    speed: 3.,
                    grade_deg: 0.,
                    dragging: false,
                },
                false,
                1.0 / 60.0,
                &flat,
            );
        }
        assert!(c.yaw_offset.abs() < 5.0, "{}", c.yaw_offset);
        // N: the camera looks north.
        c.north(120.0);
        assert!((wrap_deg(120.0 + c.yaw_offset)).abs() < 1e-9);
    }
}
