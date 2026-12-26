//! Runner animation weights: idle, walk, climb (on the walk), run; their
//! 0.25 s transitions, the clip rate and the descent posture. The skeleton
//! side (sampling, blending, IK) is `super::skeleton`.

use super::spec::*;

/// Hermite smoothstep.
pub fn smoothstep(e0: f64, e1: f64, x: f64) -> f64 {
    let t = ((x - e0) / (e1 - e0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Weights of the four clips; they sum to 1.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct AnimWeights {
    pub idle: f64,
    pub walk: f64,
    pub climb: f64,
    pub run: f64,
}

impl AnimWeights {
    pub const IDLE: AnimWeights = AnimWeights {
        idle: 1.0,
        walk: 0.0,
        climb: 0.0,
        run: 0.0,
    };

    /// Up to 10 cm of extra toe clearance on slow, steep steps.
    pub fn climb_lift(self, tempo: f64) -> f32 {
        (self.climb * (1. - tempo) * 0.18) as f32
    }

    /// Weight of the fitted feet, then the stride within that pose.
    /// A direct idle/run blend fades the planted pose without inventing a step.
    pub fn walk_contacts(self, fit_idle: bool) -> (f32, f32) {
        let moving = self.walk + self.climb;
        if !fit_idle || self.idle == 0. {
            return (moving as f32, 1.);
        }
        let fitted = moving + self.idle;
        (fitted as f32, smoothstep(0., 1., moving / fitted) as f32)
    }

    pub fn as_array(self) -> [f64; 4] {
        [self.idle, self.walk, self.climb, self.run]
    }

    fn from_array(a: [f64; 4]) -> Self {
        Self {
            idle: a[0],
            walk: a[1],
            climb: a[2],
            run: a[3],
        }
    }
}

/// Target weights for ground speed `v` (m/s) and slope (degrees, positive
/// climbs): idle below 0.2 m/s, walk to 2.2 m/s, walk → run to 2.6 m/s,
/// run beyond; the climb takes smoothstep(12°, 25°) of the walk.
pub fn target_weights(v: f64, slope_deg: f64) -> AnimWeights {
    if v < IDLE_BELOW_MPS {
        return AnimWeights::IDLE;
    }
    let run = ((v - WALK_UNTIL_MPS) / (RUN_FROM_MPS - WALK_UNTIL_MPS)).clamp(0.0, 1.0);
    stride_weights(run, slope_deg)
}

fn stride_weights(run: f64, slope_deg: f64) -> AnimWeights {
    let walking = 1.0 - run;
    let climb = smoothstep(CLIMB_FROM_DEG, CLIMB_FULL_DEG, slope_deg);
    AnimWeights {
        idle: 0.0,
        walk: walking * (1.0 - climb),
        climb: walking * climb,
        run,
    }
}

/// Adventure speed is simulated, not noisy GPS data. Only a stop is idle.
/// Ease the accelerated cadence for short, slow steps without slowing the player.
pub fn adventure_stride(speed: f64, slope_deg: f64) -> (AnimWeights, f64) {
    if speed <= 0. {
        return (AnimWeights::IDLE, 1.);
    }
    // The animation eases the change over time at the 5 km/h threshold.
    let run = if speed >= 5.0 / 3.6 { 1.0 } else { 0.0 };
    let weights = stride_weights(run, slope_deg);
    let tempo = 0.45 + 0.55 * smoothstep(0., 0.55, speed);
    (weights, tempo)
}

/// Two successive low-pass filters on the *whole* pose. Keeping the
/// intermediate pose across reversals avoids a velocity jump when speed
/// crosses 5 km/h twice within a stride. Other modes keep WeightBlender.
#[derive(Default)]
pub struct AdventureGait {
    poses: Option<(AnimWeights, AnimWeights)>,
}

impl AdventureGait {
    pub fn advance(
        &mut self,
        from: AnimWeights,
        target: AnimWeights,
        dt: f64,
        rock: f64,
    ) -> AnimWeights {
        let (lead, pose) = self.poses.get_or_insert((from, from));
        // Exact solution for a constant target during this frame. At 0.25 s
        // the new gait carries 86% of the weight, even at low frame rates.
        let t = 3.5 * dt.clamp(0., 1.) / ANIM_BLEND_S;
        let decay = (-t).exp();
        let goal = target.as_array();
        let ahead = lead.as_array();
        let old = pose.as_array();
        let next = std::array::from_fn(|i| {
            goal[i] + decay * (old[i] - goal[i] + t * (ahead[i] - goal[i]))
        });
        let next_lead = std::array::from_fn(|i| goal[i] + decay * (ahead[i] - goal[i]));
        if next.iter().zip(goal).all(|(a, b)| (a - b).abs() < 0.0001)
            && next_lead
                .iter()
                .zip(goal)
                .all(|(a, b)| (a - b).abs() < 0.001)
        {
            *lead = target;
            *pose = target;
        } else {
            *lead = AnimWeights::from_array(next_lead);
            *pose = AnimWeights::from_array(next);
        }

        // Keep tracking the underlying pace while hands are loaded. On
        // release, resume the current gait, not the one at the foot of the wall.
        let rock = rock.clamp(0., 1.);
        let mut visible = *pose;
        visible.climb += (pose.walk + pose.run) * rock;
        visible.walk *= 1. - rock;
        visible.run *= 1. - rock;
        visible
    }
}

/// Moves the weights toward their target: a full switch takes 0.25 s.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct WeightBlender {
    pub current: AnimWeights,
}

impl Default for WeightBlender {
    fn default() -> Self {
        Self {
            current: AnimWeights::IDLE,
        }
    }
}

impl WeightBlender {
    pub fn update(&mut self, target: AnimWeights, dt: f64) -> AnimWeights {
        let step = (dt.max(0.0) / ANIM_BLEND_S).min(1.0);
        let mut w = self.current.as_array();
        let t = target.as_array();
        for (c, t) in w.iter_mut().zip(t) {
            *c += (t - *c).clamp(-step, step);
        }
        let sum: f64 = w.iter().sum();
        if sum > 1e-9 {
            for c in &mut w {
                *c /= sum;
            }
        } else {
            w = t;
        }
        self.current = AnimWeights::from_array(w);
        self.current
    }
}

/// Clip playback rate: `v / v_clip`, kept in 0.6–1.8.
pub fn clip_rate(v: f64, v_clip: f64) -> f64 {
    if v_clip <= 0.0 {
        return 1.0;
    }
    (v / v_clip).clamp(CLIP_RATE_MIN, CLIP_RATE_MAX)
}

/// Cadence factor in an accelerated replay: min(multiplier, 2).
pub fn cadence_factor(multiplier: f64) -> f64 {
    multiplier.clamp(0.0, CADENCE_MULT_CAP).max(1.0)
}

/// Speed the animation reads in Rejeu: the recorded speed, capped at a run
/// beyond 25 km/h (the track is the truth, the body stays a runner).
pub fn animated_track_speed(v: f64) -> f64 {
    if v * 3.6 > FAST_TRACK_KMH {
        TRAIL_SPEED_CAP_MPS
    } else {
        v
    }
}

/// Descent posture target: (pelvis offset m, torso straightening deg).
pub fn descent_posture(slope_deg: f64, moving: bool) -> (f64, f64) {
    if moving && slope_deg < DESCENT_FROM_DEG {
        (DESCENT_PELVIS_M, DESCENT_TORSO_DEG)
    } else {
        (0.0, 0.0)
    }
}

/// Foot IK runs below 4× and not at rest seen from afar.
pub fn ik_enabled(multiplier: f64, idle: bool, camera_distance_m: f64) -> bool {
    multiplier < IK_OFF_FROM_MULT && !(idle && camera_distance_m > IK_REST_FAR_M)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adventure_gait_keeps_momentum_across_the_run_threshold() {
        let walk = adventure_stride(4.99 / 3.6, 0.).0;
        let run = adventure_stride(5. / 3.6, 0.).0;
        let mut gait = AdventureGait::default();
        let first = gait.advance(walk, run, 1. / 60., 0.);
        assert!(first.run > 0. && first.run < 0.035);
        let reverse = gait.advance(first, walk, 1. / 60., 0.);
        assert!(reverse.run > first.run && reverse.run < 0.07);
        assert_eq!(gait.advance(reverse, walk, 1., 0.), walk);
    }

    #[test]
    fn adventure_gait_is_frame_rate_independent_and_preserves_partial_steps() {
        let mut reference = None;
        for fps in [30, 60, 120] {
            let mut gait = AdventureGait::default();
            let mut pose = AnimWeights::IDLE;
            for (speed, slope, rock) in [(1., 18., 0.), (2., 0., 0.), (2., 35., 0.65), (1., 0., 0.)]
            {
                let target = adventure_stride(speed, slope).0;
                for _ in 0..fps / 10 {
                    pose = gait.advance(pose, target, 1. / fps as f64, rock);
                    let weights = pose.as_array();
                    assert!(weights.iter().all(|w| (0.0..=1.0).contains(w)));
                    assert!((weights.iter().sum::<f64>() - 1.).abs() < 1e-10);
                }
            }
            for (a, b) in pose
                .as_array()
                .into_iter()
                .zip(*reference.get_or_insert(pose.as_array()))
            {
                assert!((a - b).abs() < 1e-10);
            }
            assert_eq!(
                gait.advance(pose, AnimWeights::IDLE, 1., 0.),
                AnimWeights::IDLE
            );
        }
    }

    #[test]
    fn adventure_run_fades_the_planted_feet_without_a_false_stride() {
        let run = adventure_stride(5. / 3.6, -12.).0;
        let mut blend = WeightBlender::default();
        for target in [run, AnimWeights::IDLE] {
            let mut last = blend.current.walk_contacts(true).0;
            for _ in 0..16 {
                let weights = blend.update(target, 1. / 60.);
                let (fit, stride) = weights.walk_contacts(true);
                assert!((fit - last).abs() < 0.07);
                assert_eq!(fit * stride, 0.);
                assert_eq!(weights.walk_contacts(false).0, 0.);
                last = fit;
            }
            assert_eq!(last, target.idle as f32);
        }
        let walking = adventure_stride(4.99 / 3.6, 30.).0;
        assert_eq!(blend.update(walking, 0.125).walk_contacts(true), (1., 0.5));
        let mixed = blend.update(run, 0.05);
        let (fit, stride) = mixed.walk_contacts(true);
        assert!(fit > 0. && fit < 1. && stride > 0. && stride < 1.);
    }

    #[test]
    fn adventure_runs_from_five_kmh() {
        for slope in [0., (-0.2_f64).atan().to_degrees()] {
            assert_eq!(adventure_stride(4.99 / 3.6, slope).0.walk, 1.);
            for kmh in [5., 5.5] {
                assert_eq!(adventure_stride(kmh / 3.6, slope).0.run, 1.);
                assert_eq!(target_weights(kmh / 3.6, slope).walk, 1.);
            }
        }
    }

    #[test]
    fn blend_thresholds() {
        assert_eq!(target_weights(0.1, 0.0), AnimWeights::IDLE);
        let walk = target_weights(1.0, 0.0);
        assert_eq!((walk.walk, walk.run), (1.0, 0.0));
        let mid = target_weights(2.4, 0.0);
        assert!((mid.walk - 0.5).abs() < 1e-9 && (mid.run - 0.5).abs() < 1e-9);
        assert_eq!(target_weights(2.8, 0.0).run, 1.0);
        // Climb on the walk: none at 12°, all at 25°, half at 18.5°.
        assert_eq!(target_weights(1.0, 12.0).climb, 0.0);
        assert!((target_weights(1.0, 18.5).climb - 0.5).abs() < 1e-9);
        assert_eq!(target_weights(1.0, 30.0).climb, 1.0);
        assert_eq!(target_weights(3.0, 30.0).climb, 0.0);
        for v in [0.0, 0.5, 2.3, 4.0] {
            let w = target_weights(v, 20.0).as_array();
            assert!((w.iter().sum::<f64>() - 1.0).abs() < 1e-9);
        }
    }

    #[test]
    fn transitions_take_a_quarter_second() {
        let mut b = WeightBlender::default();
        let run = target_weights(3.0, 0.0);
        b.update(run, 0.125);
        assert!((b.current.run - 0.5).abs() < 1e-9, "{:?}", b.current);
        b.update(run, 0.125);
        assert!((b.current.run - 1.0).abs() < 1e-9);
    }

    #[test]
    fn clip_rate_and_cadence() {
        assert!((clip_rate(2.8, 3.67) - 2.8 / 3.67).abs() < 1e-12);
        assert_eq!(clip_rate(0.5, 3.67), 0.6);
        assert_eq!(clip_rate(5.0, 0.98), 1.8);
        assert_eq!(cadence_factor(0.5), 1.0);
        assert_eq!(cadence_factor(1.0), 1.0);
        assert_eq!(cadence_factor(64.0), 2.0);
        assert_eq!(animated_track_speed(3.0), 3.0);
        assert_eq!(animated_track_speed(10.0), 5.0);
    }

    #[test]
    fn descent_and_ik_rules() {
        assert_eq!(descent_posture(-20.0, true), (-0.03, 6.0));
        assert_eq!(descent_posture(-10.0, true), (0.0, 0.0));
        assert_eq!(descent_posture(-20.0, false), (0.0, 0.0));
        assert!(ik_enabled(2.0, false, 7.0));
        assert!(!ik_enabled(4.0, false, 7.0));
        assert!(!ik_enabled(1.0, true, 14.0));
        assert!(ik_enabled(1.0, true, 5.0));
    }
}
