//! Each hand plants opposite the supporting boot. Keep that point in
//! world space through the push, even while the walker turns.
use glam::{Mat4, Vec3};
use pyren3d_terrain::vegetation::smoothstep;

#[derive(Default)]
pub struct Poles {
    anchors: [Option<Vec3>; 2],
    pub stone: Option<usize>,
    pub water: Option<usize>,
}

pub struct Stride {
    pub phase: f32,
    pub slope: f32,
    pub fatigue: f32,
    pub rough: bool,
    pub powder: f32,
    pub reverse: bool,
    pub ford: f32,
}

impl Poles {
    /// Retain the last plant for the slower sound poll. A wet tip takes
    /// precedence over the underlying rock and the next plant clears it.
    pub fn plant(&mut self, foot: usize, stream: bool, rock: bool) {
        self.water = stream.then_some(foot);
        self.stone = (rock && !stream).then_some(foot);
    }

    pub fn swing(
        &mut self,
        model: Mat4,
        contact: Option<usize>,
        stride: Stride,
        ground: impl Fn(f32, f32) -> f32,
    ) -> [Vec3; 2] {
        let hill = (stride.slope / 22.).clamp(-1., 1.);
        let reach = 1. - 0.44 * stride.fatigue.clamp(0., 1.);
        let rough = if stride.rough { 1. } else { 0. };
        let inverse = model.inverse();
        [0, 1].map(|hand| {
            let side = if hand == 0 { 1. } else { -1. };
            let mut phase = (stride.phase + if hand == 0 { 0.5 } else { 0. }).fract();
            if stride.reverse {
                phase = (0.5 - phase).rem_euclid(1.);
            }
            let mut plant = Vec3::new(
                side * (0.39 + 0.07 * rough + 0.055 * stride.powder),
                0.,
                (0.13 - 0.21 * hill) * reach,
            );
            // Reach into the channel ahead of the boot, test the bed
            // under load, then lift clear of the current.
            plant.z += 0.34 * stride.ford * reach;
            if stride.reverse {
                plant.z = -plant.z;
            }
            if contact == Some(1 - hand) {
                self.anchors[hand] = Some(model.transform_point3(plant));
            }
            let push = self.anchors[hand].map_or(plant, |p| inverse.transform_point3(p));
            let swing = smoothstep(0.34, 0.96, phase);
            let mut tip = Vec3::new(
                push.x.clamp(plant.x - 0.18, plant.x + 0.18),
                0.,
                push.z.clamp(-0.88, 0.52),
            )
            .lerp(plant, swing);
            let lift = (std::f32::consts::PI * swing).sin().max(0.);
            tip.y =
                ground(tip.x, tip.z) + lift * (0.10 + 0.09 * rough + 0.13 * stride.powder) * reach;
            let probe = smoothstep(0., 0.12, phase) - smoothstep(0.19, 0.36, phase);
            tip.y += stride.ford * (0.12 * lift - 0.085 * probe);
            tip
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn walk(phase: f32) -> Stride {
        Stride {
            phase,
            slope: 0.,
            fatigue: 0.,
            rough: false,
            powder: 0.,
            reverse: false,
            ford: 0.,
        }
    }

    #[test]
    fn each_pole_plant_has_at_most_one_sound() {
        let mut poles = Poles::default();
        poles.plant(0, true, true);
        assert_eq!((poles.water, poles.stone), (Some(0), None));
        poles.plant(1, false, true);
        assert_eq!((poles.water, poles.stone), (None, Some(1)));
        poles.plant(0, false, false);
        assert_eq!((poles.water, poles.stone), (None, None));
    }

    #[test]
    fn pole_tests_the_bed_ahead_and_lifts_out_before_the_next_step() {
        let mut poles = Poles::default();
        let ford = |phase| Stride {
            ford: 1.,
            ..walk(phase)
        };
        let flat = |_: f32, _: f32| 0.;
        let first = poles.swing(Mat4::IDENTITY, Some(0), ford(0.), flat);
        assert!(first[1].z > 0.4);
        let dip = poles.swing(Mat4::IDENTITY, None, ford(0.15), flat);
        assert!(dip[1].y < -0.07);
        let lift = poles.swing(Mat4::IDENTITY, None, ford(0.65), flat);
        assert!(lift[1].y > 0.16);
    }

    #[test]
    fn opposite_point_stays_planted_then_clears_rough_ground() {
        let mut poles = Poles::default();
        assert_eq!(poles.stone, None);
        let flat = |_: f32, _: f32| 0.;
        let first = poles.swing(Mat4::IDENTITY, Some(0), walk(0.), flat);
        let moved = Mat4::from_translation(Vec3::Z * 0.25);
        let next = poles.swing(moved, None, walk(0.2), flat);
        assert!(moved.transform_point3(next[1]).distance(first[1]) < 0.001);
        assert!(next[0].y > 0.);
        let high = poles.swing(
            moved,
            None,
            Stride {
                rough: true,
                ..walk(0.2)
            },
            flat,
        );
        assert!(high[0].y > next[0].y);
        let left = poles.swing(moved, Some(1), walk(0.5), flat);
        assert!(left[0].x > 0. && left[0].y == 0. && left[1].y > 0.);
    }

    #[test]
    fn descent_reaches_forward_and_arm_fatigue_shortens_placement() {
        let tip = |slope, fatigue| {
            Poles::default().swing(
                Mat4::IDENTITY,
                Some(0),
                Stride {
                    slope,
                    fatigue,
                    ..walk(0.)
                },
                |_, z| z * 0.2,
            )[1]
        };
        assert!(tip(-20., 0.).z > tip(20., 0.).z);
        assert!(tip(-20., 1.).z < tip(-20., 0.).z);
        assert_eq!(tip(-20., 0.).y, tip(-20., 0.).z * 0.2);
    }
}
