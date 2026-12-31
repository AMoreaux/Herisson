//! Local handholds. Keep a loaded hand in world space until the next reach.
use glam::{Mat4, Vec3};
use pyren3d_terrain::trail_mode::skeleton::gesture::{Gesture, Motion};
use pyren3d_terrain::trail_mode::skeleton::{ClimbStep, Footholds};
use pyren3d_terrain::vegetation::smoothstep;
use std::f32::consts::TAU;

/// Interpolate only the last committed second of an equipped pitch. Never
/// extrapolate beyond a belay or move the coordinates used by the session.
#[derive(Clone, Copy)]
pub struct PitchStep {
    pub from: [f64; 3],
    pub alpha: f64,
}

impl PitchStep {
    pub fn position(self, to: [f64; 3]) -> [f64; 3] {
        let [x, y, z] = self.from;
        if (to[0] - x).hypot(to[2] - z) > 0.6 || (to[1] - y).abs() > 0.75 {
            return to;
        }
        std::array::from_fn(|i| self.from[i] + (to[i] - self.from[i]) * self.alpha)
    }
}

#[derive(Default)]
pub struct Scramble {
    progress: f32,
    loose: Option<(usize, f32)>,
    replacement: Option<Vec3>,
    load_time: f32,
    cooldown: f32,
    ascent: f32,
    drive: f32,
    mantle: Option<f32>,
    knee: usize,
    last_course: Option<f32>,
    pivot: Option<f32>,
    facing: Option<f32>,
    effort: Effort,
    holds: [Option<Vec3>; 2],
    arrivals: [Option<Vec3>; 2],
    last_stride: Option<(Vec3, f32)>,
    stride: f32,
    focus: Option<(Vec3, f32)>,
    pack: Vec3,
    pack_turn: Option<f32>,
    pub feet: Footholds,
}

/// Real-time animation only. Never feed these timers back into physiology.
#[derive(Default)]
struct Effort {
    load: f32,
    seconds: f32,
    work: f32,
    recovered: bool,
    shake: Option<f32>,
    hand: usize,
}

impl Effort {
    fn advance(&mut self, dt: f32, fatigue: f32, phase: f32, support: f32) {
        if support <= 0. {
            *self = Self::default();
            return;
        }
        self.load = smoothstep(0.12, 0.85, fatigue) * support;
        self.seconds += dt;
        if let Some(t) = self.shake {
            if t + dt >= 1.25 {
                self.shake = None;
                self.hand = 1 - self.hand;
            } else {
                self.shake = Some(t + dt);
            }
        } else {
            // Wait until the opposite hand has just taken the load.
            self.work += dt * smoothstep(0.32, 0.85, fatigue) * support;
            let free = (phase + if self.hand == 0 { 0.5 } else { 0. }).fract();
            let delay = if self.recovered { 4.5 } else { 1.6 };
            if self.work >= delay && support > 0.95 && (0.5..0.84).contains(&free) {
                self.shake = Some(0.);
                self.recovered = true;
                self.work = 0.;
            }
        }
    }

    fn release(&self) -> f32 {
        self.shake
            .map_or(0., |t| smoothstep(0., 0.28, t) - smoothstep(0.89, 1.25, t))
    }

    fn wrist(&self, i: usize, mut wrist: Vec3, lift: f32) -> Vec3 {
        let side = if i == 0 { 1. } else { -1. };
        // Fine tremor is strongest between holds, never displace a loaded palm.
        let tremor = self.load * lift * 0.012;
        wrist.x += tremor * (TAU * 6.1 * self.seconds + side).sin();
        wrist.y += tremor * (TAU * 4.7 * self.seconds).sin();
        if let Some(t) = self.shake.filter(|_| self.hand == i) {
            let wave = TAU * 3.2 * t;
            let loose = Vec3::new(
                side * (0.42 + 0.046 * wave.sin()),
                0.66 + 0.075 * wave.cos(),
                0.31 + 0.045 * wave.sin(),
            );
            wrist = wrist.lerp(loose, self.release());
        }
        wrist
    }
}

// A high point alone can be the tip of a spike. Compare the rise across
// a palm, including the downhill lip, before committing to a grip.
fn shelf(side: f32, wider: bool, ground: &impl Fn(f32, f32) -> f32) -> Vec3 {
    let (scale, target) = hand_reach(ground);
    let widths = if wider {
        [0.39, 0.44, 0.48]
    } else {
        [0.23, 0.34, 0.17]
    };
    let mut best = f32::NEG_INFINITY;
    let mut wrist = Vec3::ZERO;
    for width in widths {
        let x = width * side;
        for z in [0.72, 0.81, 0.63] {
            let z = z * scale;
            let y = ground(x, z);
            let across = (ground(x - 0.045, z) - ground(x + 0.045, z)).abs();
            let rise = (ground(x, z + 0.08) - y).abs();
            let lip = (y - ground(x, z - 0.08)).clamp(0., 0.12);
            let score = lip
                - rise
                - across
                - (y - target).abs() * 0.55
                - (z - 0.72 * scale).abs() * 0.18
                - (width - 0.23).abs() * 0.12;
            if score > best {
                best = score;
                wrist = Vec3::new(x, y + 0.085, z);
            }
        }
    }
    wrist
}

// On near-vertical rock, a normal 72 cm horizontal reach can put the hand
// several metres into the wall. Search for a shelf at chest height.
fn hand_reach(ground: &impl Fn(f32, f32) -> f32) -> (f32, f32) {
    let rise = ground(0., 0.30) - ground(0., 0.);
    let target = 0.72 + 0.36 * smoothstep(0.35, 0.53, rise);
    ((0.45 / rise.max(0.45)).max(0.16), target)
}

fn grip(side: f32, fine: bool, ground: &impl Fn(f32, f32) -> f32) -> Vec3 {
    if fine {
        shelf(side, false, ground)
    } else {
        // Prefer a high shelf without crossing the other arm.
        let mut next = Vec3::ZERO;
        let mut best = f32::NEG_INFINITY;
        let (scale, target) = hand_reach(ground);
        for (width, reach) in [(0.23, 0.81), (0.34, 0.76), (0.17, 0.71)] {
            let reach = reach * scale;
            let x = width * side;
            let y = ground(x, reach);
            let score = y - (y - target).abs() * 1.3;
            if score > best {
                best = score;
                next = Vec3::new(x, y + 0.085, reach - 0.04);
            }
        }
        next
    }
}

// A toe can rest on either edge of a narrow step. Keep the centre on
// smooth slopes, and cap the adjustment to avoid chasing tall spikes.
pub fn toe_height(x: f32, z: f32, ground: impl Fn(f32, f32) -> f32) -> f32 {
    let center = ground(x, z);
    let edges = ground(x - 0.045, z).max(ground(x + 0.045, z));
    center + (edges - center - 0.012).clamp(0., 0.055)
}

impl Scramble {
    pub fn approaching_lip(&self) -> bool {
        self.ascent > 0. || self.mantle.is_some()
    }

    // One pull over the lip, then one breath. Never delay simulation or inputs.
    pub fn climb(&mut self, dt: f32, course: f32, up: bool, lip: bool, phase: f32) {
        let turned = self
            .last_course
            .is_some_and(|old| ((course - old + 180.).rem_euclid(360.) - 180.).abs() > 50.);
        // A trail snap can change the course by several dozen degrees in
        // one frame. Turn around the planted hands at the downclimb rate.
        self.pivot = if !turned && self.facing.is_none() && self.progress > 0. {
            let old = self.pivot.or(self.last_course).unwrap_or(course);
            let delta = (course - old + 180.).rem_euclid(360.) - 180.;
            let step = 240. * dt;
            (delta.abs() > step).then(|| (old + step * delta.signum()).rem_euclid(360.))
        } else {
            None
        };
        self.last_course = Some(course);
        if turned {
            self.loose = None;
            self.release_grips();
        }
        if turned || (!up && !lip) {
            self.ascent = 0.;
            self.mantle = None;
        } else if up {
            self.ascent += dt;
            self.mantle = None;
        } else {
            if self.ascent >= 1.1 && self.progress >= 0.99 {
                self.knee = usize::from(phase >= 0.5);
                self.mantle = Some(0.);
                self.effort = Effort::default();
            }
            self.ascent = 0.;
            self.mantle = self.mantle.map(|t| t + dt).filter(|&t| t < 4.);
        }
        // Unload over a quarter second when stopping mid-push. A turn
        // or a mantle takes ownership of the legs immediately.
        self.drive = if turned || self.mantle.is_some() {
            self.feet = Footholds::default();
            0.
        } else if self.facing.is_some() {
            // The reversed foot cycle now owns its own world-space contacts.
            0.
        } else {
            (self.drive + if up { dt } else { -dt }).clamp(0., 0.25)
        };
    }

    pub fn pull(&self) -> Option<(usize, f32)> {
        self.mantle.filter(|&t| t < 1.4).map(|t| (self.knee, t))
    }

    fn breath(&self) -> Option<f32> {
        self.mantle.map(|t| (t - 1.4).max(0.))
    }

    // Real seconds of loaded climbing. Wait for a newly planted palm.
    pub fn fragile(
        &mut self,
        dt: f32,
        rock: bool,
        phase: f32,
        rain: f32,
        rank: u8,
    ) -> Option<usize> {
        self.cooldown = (self.cooldown - dt).max(0.);
        let climbing = rock && self.ascent > 0. && self.progress >= 0.99;
        if !climbing {
            self.load_time = 0.;
            // Finish a recoil while unloading the arms on a stop. Dropping
            // it immediately would snap both palms back to the stride.
            if self.progress == 0. || self.facing.is_some() || self.mantle.is_some() {
                self.loose = None;
            }
        }
        if let Some((i, t)) = self.loose {
            self.loose = (t + dt < 1.38).then_some((i, t + dt));
            return None;
        }
        if !climbing || self.cooldown > 0. {
            return None;
        }
        self.load_time += dt * (1. + 0.6 * self.effort.load + 0.45 * smoothstep(0., 4., rain));
        let delay = 6. + 1.4 * f32::from(rank.saturating_sub(1));
        if self.load_time < delay || self.effort.shake.is_some() || phase.fract() % 0.5 > 0.20 {
            return None;
        }
        let i = usize::from(phase < 0.5);
        self.loose = Some((i, 0.));
        self.replacement = None;
        self.load_time = 0.;
        self.cooldown = 28.;
        Some(i)
    }

    pub fn counterweight(&self) -> f32 {
        self.loose.map_or(0., |(i, t)| {
            let side = if i == 0 { -1. } else { 1. };
            side * (smoothstep(0., 0.22, t) - smoothstep(0.79, 1.35, t))
        })
    }

    pub fn strain(&mut self, dt: f32, fatigue: f32, phase: f32, support: f32) {
        if self.mantle.is_none() && self.loose.is_none() {
            self.effort.advance(dt, fatigue, phase, support);
        }
    }

    pub fn airflow(&self) -> Option<f32> {
        let e = &self.effort;
        if let Some(seconds) = self.breath() {
            return Some(
                Motion {
                    gesture: Gesture::Breath,
                    seconds,
                }
                .airflow(),
            );
        }
        (e.load > 0.).then(|| {
            Motion {
                gesture: Gesture::Breath,
                seconds: e.seconds,
            }
            .airflow()
                * e.load
        })
    }

    pub fn chest(&self) -> f32 {
        let e = &self.effort;
        let (t, load) = self.breath().map_or((e.seconds % 2.6, e.load), |t| (t, 1.));
        load * (smoothstep(0., 1., t) - smoothstep(1., 2.6, t))
    }

    /// Only turn the visual rig. A change of cable direction reverses the
    /// course instantly, so store a world bearing rather than a yaw offset.
    pub fn face_wall_from(&mut self, dt: f32, course: f32, descending: bool, heading: f32) {
        let delta = |a: f32| ((a - course + 180.).rem_euclid(360.) - 180.).abs();
        if self.facing.is_none()
            && self.last_course.is_none_or(|old| delta(old) > 50.)
            && delta(heading) > 90.
        {
            self.facing = Some(heading);
        }
        self.face_wall(dt, course, descending);
    }

    pub fn face_wall(&mut self, dt: f32, course: f32, descending: bool) {
        if !descending && self.facing.is_none() {
            return;
        }
        let desired = course + if descending { 180. } else { 0. };
        let facing = self.body_bearing(course);
        let delta = (desired - facing + 180.).rem_euclid(360.) - 180.;
        let step = 240. * dt;
        self.facing = if !descending && delta.abs() <= step {
            None
        } else {
            Some((facing + delta.clamp(-step, step)).rem_euclid(360.))
        };
    }

    pub fn bearing(&self, course: f32) -> f32 {
        self.facing.unwrap_or(course)
    }

    pub fn body_bearing(&self, course: f32) -> f32 {
        self.facing.or(self.pivot).unwrap_or(course)
    }

    fn turn_angle(&self, course: f32) -> f32 {
        ((self.bearing(course) - course + 180.).rem_euclid(360.) - 180.).abs()
    }

    /// Reverse the leg cycle while side-on, before either palm bears weight.
    /// Otherwise mirroring the reach phase can move a loaded hand abruptly.
    pub fn stride_direction(&self, course: f32) -> f64 {
        1. - 2. * f64::from(smoothstep(68., 112., self.turn_angle(course)))
    }

    pub fn descent(&self, course: f32) -> f32 {
        smoothstep(112., 176., self.turn_angle(course))
    }

    /// When backing uphill, keep the hands free until the chest faces
    /// uphill. For a descent the wall is behind the direction of travel.
    pub fn facing_load(&self, course: f32, ascending: bool) -> f32 {
        if ascending {
            1. - smoothstep(4., 68., self.turn_angle(course))
        } else {
            self.descent(course)
        }
    }

    pub fn advance(&mut self, dt: f32, active: bool, poles: bool) {
        let target = if active { 1. } else { 0. };
        let step = dt / if poles { 0.92 } else { 0.42 };
        self.progress += (target - self.progress).clamp(-step, step);
        if self.support(poles) == 0. {
            self.loose = None;
            self.release_grips();
        }
    }

    fn release_grips(&mut self) {
        self.replacement = None;
        self.holds = [None; 2];
        self.arrivals = [None; 2];
        self.last_stride = None;
        self.stride = 0.;
    }

    pub fn folded(&self) -> f32 {
        smoothstep(0., 0.52, self.progress)
    }

    /// Shorten the stride before the first full hand load. Over the lip,
    /// the trailing foot takes over as the raised knee comes back down.
    pub fn rock_gait(&self) -> f64 {
        f64::from(match self.mantle {
            Some(t) => 1. - smoothstep(0.94, 1.4, t),
            None => smoothstep(0., 0.82, self.progress),
        })
    }

    pub fn support(&self, poles: bool) -> f32 {
        if let Some(t) = self.mantle {
            return 1. - smoothstep(0.82, 1.4, t);
        }
        smoothstep(if poles { 0.52 } else { 0. }, 1., self.progress)
    }

    pub fn step(&self, phase: f32, support: f32) -> Option<ClimbStep> {
        let weight = support
            * smoothstep(0., 0.25, self.drive)
            * (1. - self.effort.release())
            * (1. - self.counterweight().abs());
        (weight > 0.).then_some(ClimbStep {
            phase,
            weight,
            focus: self.focus,
        })
    }

    // The spine already carries the bag. Delay only the extra displacement,
    // keeping the straps close to the shoulders at any frame rate.
    pub fn pack_lag(&mut self, dt: f32, transfer: Vec3) -> Vec3 {
        if self.drive == 0. {
            self.pack = Vec3::ZERO;
            return Vec3::ZERO;
        }
        self.pack = self.pack.lerp(transfer, 1. - (-dt / 0.12).exp());
        ((self.pack - transfer) * 0.42).clamp_length_max(0.022)
    }

    // Read the final spine twist in the bag's bind frame, independently
    // of forward lean. Pivot at the straps so the bottom lags the most.
    pub fn follow_turn(&mut self, back: Mat4, dt: f32) -> Mat4 {
        if self.drive == 0. {
            self.pack_turn = None;
            return back;
        }
        let turn = back.z_axis.x.atan2(back.x_axis.x);
        let delayed = self.pack_turn.get_or_insert(turn);
        *delayed += (turn - *delayed) * (1. - (-dt / 0.12).exp());
        let lag = ((*delayed - turn) * 0.55).clamp(-0.085, 0.085);
        let straps = Vec3::new(0., 1.40, -0.12);
        back * Mat4::from_translation(straps)
            * Mat4::from_rotation_y(lag)
            * Mat4::from_translation(-straps)
    }

    pub fn targets(
        &mut self,
        model: Mat4,
        phase: f32,
        fine: bool,
        ground: impl Fn(f32, f32) -> f32,
    ) -> [Vec3; 2] {
        self.focus = None;
        let inverse = model.inverse();
        let origin = model.w_axis.truncate();
        let mut previous = phase;
        if let Some((last, old_phase)) = self.last_stride {
            let advance = (phase - old_phase).rem_euclid(1.);
            let delta = inverse.transform_vector3(origin - last);
            if delta.length() > 0.6 || advance > 0.45 {
                self.release_grips();
            } else {
                previous = old_phase;
                if advance > 0.0001 {
                    let distance = (delta.z / advance).clamp(-1.1, 1.1);
                    self.stride += (distance - self.stride) * (advance * 16.).min(1.);
                }
            }
        }
        self.last_stride = Some((origin, phase));
        // Aim at the shelf at first contact. Reach it a little earlier on
        // ascent, leaving the descent and recovery timing intact.
        let probe = self.step(phase, 1.).map_or(0., |s| s.weight);
        let touch = 0.98 - (0.98 - ClimbStep::TOUCH) * probe;
        [0, 1].map(|i| {
            let side = if i == 0 { 1. } else { -1. };
            let offset = if i == 0 { 0.5 } else { 0. };
            let cycle = (phase + offset).fract();
            // A slow frame can skip the instant the fingers touch down.
            let brace =
                (self.effort.shake.is_some() && self.effort.hand != i) || self.loose.is_some();
            if cycle < (previous + offset).fract() {
                let arrival = self.arrivals[i].take();
                // A hold can break on the very frame the palm lands.
                // Recoil from the new lip, not from the previous stride.
                if !brace || self.loose == Some((i, 0.)) {
                    self.holds[i] = arrival;
                }
            }
            let swing = smoothstep(0.38, touch, cycle)
                * if brace {
                    1. - self.effort.release()
                } else {
                    1.
                };
            let lift = (swing * std::f32::consts::PI).sin().max(0.);
            // The departure point can pass behind the climber during
            // the swing. Never replace it with the destination mid-arc.
            let plant = self.holds[i].map(|world| {
                let mut p = inverse.transform_point3(world);
                if fine && self.arrivals[i].is_none() {
                    p.y = ground(p.x, p.z).clamp(-0.5, 1.15) + 0.085;
                }
                p
            });
            // Look ahead before the fingers leave the previous hold. The
            // search does not move the planted wrist until swing begins.
            let focus = if self.drive > 0. {
                smoothstep(0.17, 0.36, cycle) - smoothstep(0.49, 0.67, cycle)
            } else {
                0.
            };
            let next = if let Some(held) = plant.filter(|_| swing == 0. && focus == 0.) {
                held
            } else if let Some(world) = self.arrivals[i] {
                inverse.transform_point3(world)
            } else {
                // Pick once at lift-off, in the frame expected at touchdown.
                // Re-scoring adjacent lips mid-flight makes the hand flicker.
                let leaving = swing > 0. && previous != phase;
                let lead = if leaving {
                    self.stride * (touch - cycle).max(0.)
                } else {
                    0.
                };
                let base = ground(0., lead);
                let mut target = grip(side, fine, &|x, z| ground(x, z + lead) - base);
                target.y = target.y.clamp(-0.415, 1.235);
                target.z += lead;
                target.y += base;
                if leaving {
                    self.arrivals[i] = Some(model.transform_point3(target));
                }
                target
            };
            if focus > 0. {
                self.focus = Some((next, focus));
            }
            let plant = plant.unwrap_or(next);
            // Do not repeatedly round-trip an anchor through model space.
            let anchor = self.holds[i].get_or_insert_with(|| model.transform_point3(plant));
            if fine && self.arrivals[i].is_none() {
                anchor.y = model.transform_point3(plant).y;
            }
            let mut wrist = plant.lerp(next, swing);
            wrist.y += 0.16 * lift;
            wrist.x += side * 0.075 * lift;
            if let Some((_, t)) = self.pull() {
                let x = 0.28 * side;
                let z = 0.75 - 0.31 * smoothstep(0.28, 1.12, t);
                let rim = Vec3::new(x, ground(x, z) + 0.085, z);
                return wrist.lerp(rim, smoothstep(0., 0.34, t));
            }
            if let Some((lost, t)) = self.loose {
                let resume = smoothstep(1.02, 1.38, t);
                if lost != i {
                    return wrist.lerp(plant, smoothstep(0., 0.12, t) * (1. - resume));
                }
                if t >= 0.42 && self.replacement.is_none() {
                    let ledge = if fine {
                        shelf(side, true, &ground)
                    } else {
                        let x = side * 0.39;
                        Vec3::new(x, ground(x, 0.69) + 0.085, 0.69)
                    };
                    self.replacement = Some(model.transform_point3(ledge));
                    self.holds[i] = self.replacement;
                    self.arrivals[i] = None;
                }
                let replacement = self
                    .replacement
                    .map_or(plant, |p| inverse.transform_point3(p));
                let recoil = Vec3::new(side * 0.32, 1.04, 0.34);
                let mut free = wrist.lerp(recoil, smoothstep(0., 0.16, t));
                free.x += side * 0.085 * (smoothstep(0.18, 0.41, t) - smoothstep(0.41, 0.73, t));
                return free
                    .lerp(replacement, smoothstep(0.42, 0.9, t))
                    .lerp(wrist, resume);
            }
            self.effort.wrist(i, wrist, lift)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pitch_moves_on_each_frame_without_predicting_the_next_hold() {
        use pyren3d_terrain::{aventure, sortie::clock::Accumulator};
        for fps in [20, 60, 120] {
            let mut clock = Accumulator::default();
            let mut position = [0.; 3];
            let mut from = position;
            let mut previous = position;
            let mut measurements = 0;
            for _ in 0..4 * fps {
                let dt = 1. / f64::from(fps);
                let frame = aventure::frame(&mut clock, dt);
                if frame.steps > 0 {
                    from = position;
                    position[0] += 0.03;
                    position[1] += 0.05;
                }
                let visible = PitchStep {
                    from,
                    alpha: frame.alpha,
                }
                .position(position);
                assert!(visible[1] <= position[1]);
                if previous[1] > 0. {
                    let increment = visible[1] - previous[1];
                    assert!((increment - 0.05 * dt * aventure::SPEED).abs() < 1e-8);
                    measurements += 1;
                }
                previous = visible;
            }
            assert!(measurements > 3 * fps);
        }
        let start = PitchStep {
            from: [0.; 3],
            alpha: 0.4,
        };
        assert_eq!(start.position([20.; 3]), [20.; 3]);
    }

    #[test]
    fn a_backward_descent_already_faces_the_wall() {
        let mut s = Scramble::default();
        for _ in 0..120 {
            s.face_wall_from(1. / 60., 180., true, 0.);
            s.climb(1. / 60., 180., false, false, 0.);
            assert_eq!(s.body_bearing(180.), 0.);
            assert_eq!(s.stride_direction(180.), -1.);
            assert_eq!(s.facing_load(180., false), 1.);
        }
        let mut s = Scramble::default();
        s.face_wall_from(1. / 60., 180., false, 0.);
        assert_eq!(s.facing_load(180., true), 0.);
        for _ in 0..60 {
            s.climb(1. / 60., 180., true, false, 0.);
            s.face_wall_from(1. / 60., 180., false, 0.);
        }
        assert_eq!(s.facing_load(180., true), 1.);
    }

    #[test]
    fn steep_contacts_are_in_front_of_the_rock_at_chest_height() {
        for deg in [55_f32, 60., 64.] {
            let grade = deg.to_radians().tan();
            let ground = |_: f32, z: f32| z * grade;
            for fine in [true, false] {
                let wrist = grip(1., fine, &ground);
                assert!((0.85..1.32).contains(&wrist.y), "{deg} {wrist}");
                assert!(wrist.y >= ground(wrist.x, wrist.z));
            }
        }
    }

    #[test]
    fn approach_loads_the_feet_before_the_hands_then_recovers_the_new_pace() {
        use pyren3d_terrain::trail_mode::anim::{adventure_stride, AdventureGait};
        for poles in [false, true] {
            for fps in [30, 60, 120] {
                let mut s = Scramble::default();
                let mut gait = AdventureGait::default();
                let run = adventure_stride(2., 0.).0;
                let walk = adventure_stride(1., 0.).0;
                let mut pose = run;
                let dt = 1. / fps as f32;
                for frame in 0..4 * fps {
                    let up = frame < 3 * fps / 2;
                    let target = if up { run } else { walk };
                    let old = pose;
                    pose = gait.advance(old, target, dt.into(), s.rock_gait());
                    s.climb(dt, 0., up, !up && poles, 0.3);
                    s.advance(dt, up || s.pull().is_some(), poles);
                    if frame == 3 * fps / 2 {
                        assert_eq!(s.pull().is_some(), poles);
                    }
                    assert!((old.climb - pose.climb).abs() < 5. / fps as f64);
                    if s.support(poles) > 0.99 {
                        assert_eq!(pose.run, 0.);
                        assert!(pose.climb > 0.99);
                    }
                }
                assert_eq!(pose, walk);
            }
        }
    }

    #[test]
    fn wrists_and_elbows_follow_a_continuous_arc_across_touchdown() {
        use pyren3d_terrain::trail_mode::{anim::target_weights, glb::parse_glb, skeleton::Rig};
        let asset = parse_glb(include_bytes!("../assets/runner.glb")).unwrap();
        let rig = Rig::from_glb(&asset).unwrap();
        let hands = ["hand_l", "hand_r"].map(|name| {
            let hand = rig.names.iter().position(|n| n == name).unwrap();
            let elbow = rig.parent[hand].unwrap();
            [rig.parent[elbow].unwrap(), elbow, hand]
        });
        // Twice through both handovers, including a ripple which changes
        // which of two neighbouring shelves would win on each frame.
        for (stride, ripple, fine) in [(0.84, 0., true), (0.32, 0.01, true), (0.9, 0., false)] {
            for fps in [30, 60, 120] {
                let mut s = Scramble::default();
                let mut last = [None; 2];
                let mut anchors = [None; 2];
                let dt = 1. / fps as f32;
                let rock = |x: f32, z: f32| 0.96 * z + ripple * (17. * z + 9. * x).sin();
                for frame in 0..(4.3 * fps as f32) as usize {
                    let cycle = frame as f32 * dt / 2.133;
                    let phase = cycle.fract();
                    let z = cycle * stride;
                    let ground = |x: f32, dz: f32| rock(x, z + dz) - rock(0., z);
                    let model = Mat4::from_translation(Vec3::new(0., rock(0., z), z));
                    s.climb(dt, 0., true, false, phase);
                    let wrists = s.targets(model, phase, fine, ground);
                    let mut pose = rig.blend(target_weights(1., 42.), [phase; 4]);
                    rig.foot_ik_with_lift(
                        &mut pose,
                        &|x, z| ground(x, z).clamp(-0.5, 0.5),
                        &|_, _| Vec3::new(0., 1., -0.96).normalize(),
                        1.,
                        0.08,
                    );
                    rig.scramble(&mut pose, wrists, 1., 0.);
                    rig.clear_slope_with_grips(
                        &mut pose,
                        ground,
                        1.,
                        s.step(phase, 1.)
                            .map(pyren3d_terrain::trail_mode::skeleton::RockStep::Up),
                        Some((&mut s.feet, model)),
                        Some(wrists),
                    );
                    let g = rig.globals(&pose);
                    for (i, chain) in hands.into_iter().enumerate() {
                        let target = model.transform_point3(wrists[i]);
                        let t = (phase + if i == 0 { 0.5 } else { 0. }).fract();
                        if !(0.38..ClimbStep::TOUCH).contains(&t) {
                            let anchor = anchors[i].get_or_insert(target);
                            assert!(target.distance(*anchor) < 0.001, "sliding grip at {phase}");
                        } else {
                            anchors[i] = None;
                        }
                        let [shoulder, elbow, wrist] =
                            chain.map(|j| model.transform_point3(g[j].w_axis.truncate()));
                        let span = shoulder.distance(elbow) + elbow.distance(wrist);
                        assert!(
                            shoulder.distance(wrist) < 0.99 * span,
                            "locked elbow at {phase}"
                        );
                        let rotation = glam::Quat::from_mat4(&g[chain[2]]).normalize();
                        if let Some((w, e, r)) = last[i].replace((wrist, elbow, rotation)) {
                            let speed = wrist.distance(w) / dt;
                            let elbow_speed = elbow.distance(e) / dt;
                            let spin = rotation.angle_between(r) / dt;
                            // Keep probing below ten degrees per frame at 30 Hz.
                            if (0.63..0.97).contains(&t) {
                                assert!(spin.to_degrees() < 300., "probe at {t}: {spin} rad/s");
                            }
                            assert!(speed < 2.5 && elbow_speed < 3.5 && spin < 10.,
                                "{fps} fps at {phase}, wrist {speed}, elbow {elbow_speed}, rotation {spin}");
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn gaze_previews_the_next_hold_while_the_wrist_stays_planted() {
        for (hand, start) in [(1, 0.), (0, 0.5)] {
            let mut s = Scramble::default();
            let rock = |_: f32, z: f32| 0.96 * z;
            s.climb(0.5, 0., true, false, start);
            let held = s.targets(Mat4::IDENTITY, start, true, rock)[hand];
            let model = Mat4::from_translation(Vec3::new(0., 0.096, 0.1));
            let phase = start + 0.36;
            let wrist = s.targets(model, phase, true, rock)[hand];
            let (next, focus) = s.step(phase, 1.).unwrap().focus.unwrap();
            assert!(focus > 0.99 && next.z > wrist.z + 0.09);
            assert_eq!(next, shelf(held.x.signum(), false, &rock));
            assert!(model.transform_point3(wrist).distance(held) < 0.001);
            assert!(s.step(phase, 0.).is_none());
            s.climb(0.1, 0., false, false, phase);
            let weight = s.step(phase, 1.).unwrap().weight;
            assert!(weight > 0. && weight < 1.);
            s.climb(0.2, 0., false, false, phase);
            assert!(s.step(phase, 1.).is_none());
        }
    }

    #[test]
    fn pack_turns_about_the_straps_and_settles_at_any_frame_rate() {
        let back = Mat4::from_rotation_x(0.95) * Mat4::from_rotation_y(0.32);
        let pivot = Vec3::new(0., 1.4, -0.12);
        let after = |fps| {
            let mut s = Scramble::default();
            s.climb(0.5, 0., true, false, 0.3);
            s.follow_turn(Mat4::IDENTITY, 0.016);
            let mut bag = back;
            for _ in 0..fps / 10 {
                bag = s.follow_turn(back, 1. / fps as f32);
            }
            assert!(
                bag.transform_point3(pivot)
                    .distance(back.transform_point3(pivot))
                    < 0.0001
            );
            let lag = (back.inverse() * bag).z_axis.x;
            assert!((-0.09..-0.01).contains(&lag), "{lag}");
            assert!(s.follow_turn(back, 1.).abs_diff_eq(back, 0.001));
            s.climb(0.1, 180., true, false, 0.4);
            assert_eq!(s.follow_turn(Mat4::IDENTITY, 0.016), Mat4::IDENTITY);
            lag
        };
        assert!((after(30) - after(60)).abs() < 0.0001);
    }

    #[test]
    fn pack_follows_the_push_and_the_leg_reloads_after_a_broken_hold() {
        let mut s = Scramble::default();
        s.climb(0.5, 0., true, false, 0.2);
        let shift = Vec3::new(0.08, 0.05, 0.);
        let lag = s.pack_lag(0.016, shift);
        assert!(lag.x < 0. && lag.y < 0. && lag.length() <= 0.0221);
        assert!(s.pack_lag(0.5, shift).length() < 0.001);
        assert!(s.pack_lag(0.016, Vec3::ZERO).x > 0.);
        s.loose = Some((1, 0.5));
        assert!(s.step(0.2, 1.).is_none());
        s.loose = Some((1, 1.34));
        assert!(s.step(0.2, 1.).unwrap().weight > 0.99);
        s.climb(0.3, 0., false, false, 0.2);
        assert_eq!(s.pack_lag(0.016, shift), Vec3::ZERO);
    }

    #[test]
    fn mantle_only_after_sustained_ascent_then_one_breath() {
        for (duration, lip, course, expected) in [
            (15, false, 0., false),
            (5, true, 0., false),
            (15, true, 180., false),
            (15, true, 0., true),
        ] {
            let mut s = Scramble::default();
            for _ in 0..duration {
                s.climb(0.1, 0., true, false, 0.);
                s.advance(0.1, true, true);
            }
            s.climb(0.1, course, false, lip, 0.7);
            assert_eq!(s.pull().is_some(), expected);
            assert_eq!(s.approaching_lip(), expected);
            if expected {
                assert_eq!(s.pull().unwrap().0, 1);
                for i in 1..=42 {
                    s.climb(0.1, course, false, true, 0.);
                    if i == 18 {
                        assert!(s.pull().is_none() && s.chest() > 0. && s.airflow().unwrap() > 0.);
                    }
                    if i == 30 {
                        assert!(s.airflow().unwrap() < 0.);
                    }
                }
                assert!(s.airflow().is_none());
            }
        }
    }

    #[test]
    fn breaking_on_touchdown_keeps_the_new_hold_until_recoil() {
        for (i, start) in [(0, 0.5), (1, 0.)] {
            let mut s = Scramble::default();
            let ground = |_: f32, z: f32| 0.96 * z;
            s.climb(1., 0., true, false, start);
            s.advance(1., true, false);
            let mut contact = Vec3::ZERO;
            for frame in 0..=100 {
                let t = frame as f32 / 100.;
                let phase = (start + t).fract();
                let model = Mat4::from_translation(Vec3::new(0., 0.96, 1.) * (t * 0.84));
                if frame == 100 {
                    assert_eq!(s.fragile(7., true, phase, 0., 1), Some(i));
                }
                let hand = model.transform_point3(s.targets(model, phase, true, ground)[i]);
                if frame == 100 {
                    assert!(hand.distance(contact) < 0.001);
                }
                contact = hand;
            }
        }
    }

    #[test]
    fn stopping_mid_recovery_unloads_the_replacement_grip() {
        let ground = |_: f32, z: f32| 0.96 * z;
        for poles in [false, true] {
            let mut s = Scramble::default();
            s.climb(1., 0., true, false, 0.);
            s.advance(1., true, poles);
            let lost = s.fragile(7., true, 0., 0., 1).unwrap();
            s.fragile(0.94, true, 0.44, 0., 1);
            let before = s.targets(Mat4::IDENTITY, 0.44, true, ground)[lost];
            s.climb(0.016, 0., false, false, 0.44);
            s.advance(0.016, false, poles);
            assert!(s.fragile(0.016, false, 0.44, 0., 1).is_none());
            let after = s.targets(Mat4::IDENTITY, 0.44, true, ground)[lost];
            assert!(after.distance(before) < 0.001);
            s.advance(0.5, false, poles);
            assert_eq!(s.support(poles), 0.);
            assert!(s.loose.is_none() && s.replacement.is_none());
        }
    }

    #[test]
    fn loose_hold_recoils_replants_and_cannot_repeat_immediately() {
        for phase in [0.1, 0.6] {
            let mut s = Scramble::default();
            let ground = |_: f32, z: f32| 0.75 * z;
            s.climb(7., 0., true, false, phase);
            s.advance(1., true, false);
            let before = s.targets(Mat4::IDENTITY, phase, false, ground);
            assert!(s.fragile(5., true, phase, 0., 1).is_none());
            let i = s.fragile(1.1, true, phase, 0., 1).unwrap();
            assert_eq!(before, s.targets(Mat4::IDENTITY, phase, false, ground));
            let planted = s.holds[1 - i].unwrap();
            assert!(s.fragile(0.25, true, phase, 0., 1).is_none());
            let pulled = s.targets(Mat4::IDENTITY, phase, false, ground);
            assert!(pulled[i].z < 0.4 && pulled[1 - i].distance(planted) < 0.001);
            assert!(s.counterweight() * pulled[i].x < 0.);
            s.fragile(0.7, true, phase, 0., 1);
            let new = s.targets(Mat4::IDENTITY, phase, false, ground);
            assert!(new[i].x.abs() > 0.37 && new[i].z > 0.65);
            s.fragile(0.5, true, phase, 0., 1);
            assert_eq!(s.counterweight(), 0.);
            assert!(s.fragile(7., true, phase, 4., 1).is_none());
            assert!(s.fragile(40., false, phase, 4., 1).is_none());
        }
    }

    #[test]
    fn fatigue_drives_breath_and_shakes_one_arm_at_a_time() {
        for fps in [15, 60] {
            let mut s = Scramble::default();
            let dt = 1. / fps as f32;
            let mut released = Vec::new();
            for frame in 0..(16 * fps) {
                let phase = (frame as f32 * dt * 0.7).fract();
                s.strain(dt, 0.9, phase, 1.);
                let hands = s.targets(Mat4::IDENTITY, phase, false, |_, z| z * 0.8);
                if s.effort.release() > 0.99 {
                    let i = s.effort.hand;
                    assert!(hands[i].z < 0.38 && hands[1 - i].z > 0.65);
                    if released.last() != Some(&i) {
                        released.push(i);
                    }
                }
                assert!(s.airflow().unwrap().abs() <= 1.);
                assert!((0. ..=1.).contains(&s.chest()));
            }
            assert!(released.starts_with(&[0, 1, 0]));
            s.strain(dt, 0.9, 0., 0.);
            assert!(s.airflow().is_none() && s.effort.shake.is_none());
        }
    }

    #[test]
    fn fresh_arms_and_loaded_palms_do_not_tremble() {
        let mut s = Scramble::default();
        let p = Vec3::ONE;
        s.strain(0.12, 0.05, 0., 1.);
        assert_eq!(s.effort.wrist(0, p, 1.), p);
        assert!(s.airflow().is_none());
        s.strain(0.05, 0.75, 0., 1.);
        assert_eq!(s.effort.wrist(0, p, 0.), p);
        let d = p.distance(s.effort.wrist(0, p, 1.));
        assert!(d > 0. && d < 0.018);
    }

    #[test]
    fn a_snapped_trail_turn_does_not_yank_the_loaded_hands() {
        let mut s = Scramble::default();
        s.climb(1., 350., true, false, 0.);
        s.advance(1., true, false);
        for i in 1..=12 {
            s.climb(1. / 60., 30., true, false, 0.);
            assert_eq!(s.body_bearing(30.), (350. + (4 * i).min(40) as f32) % 360.);
            assert_eq!(s.descent(30.), 0.);
            assert_eq!(s.support(false), 1.);
        }
        s.climb(1. / 60., 210., true, false, 0.);
        assert_eq!(s.body_bearing(210.), 210.);
    }

    #[test]
    fn legs_reverse_before_hand_contact_and_after_release() {
        for fps in [30, 60, 120] {
            let mut s = Scramble::default();
            let mut previous = 1.;
            for down in [true, false] {
                for _ in 0..fps {
                    s.face_wall(1. / fps as f32, 12., down);
                    let direction = s.stride_direction(12.);
                    assert!((direction - previous).abs() <= 17. / fps as f64);
                    if s.descent(12.) > 0. {
                        assert_eq!(direction, -1.);
                    }
                    previous = direction;
                }
                assert_eq!(previous, if down { -1. } else { 1. });
            }
        }
    }

    #[test]
    fn wall_turn_is_visual_and_survives_a_cable_reversal() {
        let mut s = Scramble::default();
        s.face_wall(0.25, 350., true);
        assert_eq!(s.bearing(350.), 290.);
        assert_eq!(s.descent(350.), 0.);
        s.face_wall(0.5, 350., true);
        assert_eq!(s.bearing(350.), 170.);
        assert_eq!(s.descent(350.), 1.);
        s.face_wall(0.1, 170., false);
        assert_eq!(s.bearing(170.), 170.);
        assert_eq!(s.descent(170.), 0.);
        s.face_wall(1., 15., true);
        s.face_wall(1., 15., false);
        assert_eq!(s.bearing(15.), 15.);
    }

    #[test]
    fn stow_before_loading_and_release_before_unfolding() {
        let mut s = Scramble::default();
        s.advance(0.3, true, true);
        assert!(s.folded() > 0. && s.support(true) == 0.);
        s.advance(0.7, true, true);
        assert_eq!(s.support(true), 1.);
        s.advance(0.2, false, true);
        assert_eq!(s.folded(), 1.);
        s.advance(1., false, true);
        assert_eq!(s.folded(), 0.);
    }

    #[test]
    fn both_palms_choose_a_lip_above_the_boot_limit_and_track_refinement() {
        let mut s = Scramble::default();
        let rock = |x: f32, z: f32| {
            if (x.abs() - 0.34).abs() < 0.06 && z >= 0.69 {
                0.72
            } else {
                z * 0.85
            }
        };
        for (i, phase) in [(0, 0.5), (1, 0.)] {
            let p = s.targets(Mat4::IDENTITY, phase, true, rock)[i];
            assert!((p.x.abs() - 0.34).abs() < 0.001 && (p.y - 0.805).abs() < 0.001);
            let q = s.targets(Mat4::IDENTITY, phase + 0.1, true, |x, z| rock(x, z) + 0.08)[i];
            assert!(q.distance(p + Vec3::Y * 0.08) < 0.001);
            let backup = shelf(p.x.signum(), true, &rock);
            assert!(backup.x.abs() > 0.37 && backup.x.signum() == p.x.signum());
        }
    }

    #[test]
    fn toe_finds_a_narrow_step_on_either_edge_without_following_a_spike() {
        for side in [-1., 1.] {
            assert_eq!(
                toe_height(0., 0., |x, _| if x * side > 0.04 { 1. } else { 0. }),
                0.055
            );
        }
        assert_eq!(toe_height(0., 0., |x, _| 0.1 * x), 0.);
    }

    #[test]
    fn support_stays_on_the_same_shelf_while_the_other_hand_searches() {
        let mut s = Scramble::default();
        let ground = |_: f32, z: f32| 0.8 * z;
        let start = s.targets(Mat4::IDENTITY, 0., false, ground);
        let model = Mat4::from_translation(Vec3::new(0., 0.12, 0.15));
        let next = s.targets(model, 0.19, false, ground);
        assert!(model.transform_point3(next[1]).distance(start[1]) < 0.001);
        assert!(next[0].y > start[0].y);
        let jump = s.targets(Mat4::from_translation(Vec3::X * 100.), 0.2, false, ground);
        assert!(jump.iter().all(|p| p.x.abs() < 0.5));
    }
}
