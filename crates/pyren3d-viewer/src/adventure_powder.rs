//! Local powder on the outer garment and the pack. The coverage stays in
//! bind space, but a clump released by a strap pull falls in world space.
use glam::{Mat4, Vec2, Vec3};
use pyren3d_terrain::{
    fauna::anatomy::Part,
    trail_mode::skeleton::gesture::{Gesture, Motion},
    vegetation::smoothstep,
    weather::Conditions,
};

#[derive(Default, Clone, Copy)]
pub struct Gear {
    pub shirt: &'static str,
    pub hood: bool,
    pub bag: &'static str,
    pub bag_top: f32,
}

struct Clump {
    origin: Vec3,
    velocity: Vec3,
    radius: f32,
    age: f32,
}

#[derive(Default)]
pub struct Powder {
    gear: Gear,
    // +X (left) and -X (right), first the garment, then the pack.
    cover: [f32; 4],
    pulled: [bool; 2],
    falling: Vec<Clump>,
    bag: Mat4,
    hood: Mat4,
}

impl Powder {
    /// Scatter loose snow backwards and to either side of the planted shoe.
    pub fn kick(&mut self, sole: Vec3, heading: f32, depth: f32) {
        if depth <= 0. || self.falling.len() >= 96 {
            return;
        }
        let (x, z) = heading.to_radians().sin_cos();
        let ahead = Vec3::new(x, 0., z);
        let across = ahead.cross(Vec3::Y);
        for i in 0..12 {
            let (a, b) = (i as f32 * 2.4 + sole.x + sole.z).sin_cos();
            self.falling.push(Clump {
                origin: sole + Vec3::Y * 0.035 + across * (a * 0.07) + ahead * (b * 0.1),
                velocity: (across * a * 0.85 - ahead * (0.6 + 0.5 * b)
                    + Vec3::Y * (1.15 + 0.95 * (a * b + 0.5)))
                    * depth.sqrt(),
                radius: (0.036 + 0.016 * b) * depth,
                age: 0.,
            });
        }
    }

    /// Called after the collar and bag have followed the animated spine.
    pub fn dress(&mut self, gear: Gear, bag: Mat4, hood: Mat4) -> [f32; 4] {
        if self.gear.shirt != gear.shirt {
            self.cover[..2].fill(0.);
        }
        if self.gear.bag != gear.bag {
            self.cover[2..].fill(0.);
        }
        if self
            .bag
            .w_axis
            .truncate()
            .distance_squared(bag.w_axis.truncate())
            > 9.
        {
            self.falling.clear();
        }
        self.gear = gear;
        self.bag = bag;
        self.hood = hood;
        self.cover
    }

    fn shed(&mut self, i: usize, side: f32) {
        let cloth = self.cover[i];
        let pack = self.cover[i + 2];
        self.cover[i] *= 0.26;
        self.cover[i + 2] *= 0.14;
        // The shoulder seam, folded hood and lid have different heights.
        // Leave the opposite half undisturbed until its own tug.
        let sources = [
            (cloth, self.bag, Vec3::new(0.19 * side, 1.51, -0.07)),
            (
                if self.gear.hood { cloth } else { 0. },
                self.hood,
                Vec3::new(0.08 * side, 1.54, -0.14),
            ),
            (
                pack,
                self.bag,
                Vec3::new(0.09 * side, self.gear.bag_top, -0.21),
            ),
        ];
        for (index, (depth, frame, at)) in sources.into_iter().enumerate() {
            if depth < 0.06 {
                continue;
            }
            let count = (depth * 10.).ceil() as usize;
            for k in 0..count {
                let (x, z) = (2.4 * k as f32 + index as f32).sin_cos();
                let offset = Vec3::new(x, 0., z) * 0.028;
                let scatter = (3.8 * k as f32 + 2. * index as f32).sin();
                let toss = Vec3::new(
                    side * (0.50 + 0.29 * x),
                    0.32 + z * 0.30,
                    -0.56 + scatter * 0.34,
                );
                self.falling.push(Clump {
                    origin: frame.transform_point3(at + offset),
                    velocity: frame.transform_vector3(toss),
                    radius: (0.012 + 0.006 * scatter) * (0.7 + depth),
                    age: 0.,
                });
            }
        }
    }

    pub fn advance(&mut self, dt: f32, weather: &Conditions, drift: f32, motion: Option<Motion>) {
        if dt <= 0. {
            return;
        }
        let temp = weather.t_c as f32;
        let cold = smoothstep(0., 3., -temp);
        let precipitation = weather.precip_mm_h as f32;
        let fall = if weather.snowing {
            (weather.snowfall_cm_h as f32)
                .max(0.7 * precipitation)
                .min(6.)
        } else {
            0.
        };
        // One strong gust leaves a dusting. A sustained shower builds a
        // thicker layer. No accumulation from cold or standing snow alone.
        let deposit = (0.017 * fall + 0.24 * drift) * cold;
        let rain = if weather.snowing { 0. } else { precipitation };
        let loss = 0.002 + 0.012 * temp.max(0.) + 0.048 * rain;
        self.falling.retain_mut(|c| {
            c.age += dt;
            c.age < 0.58
        });
        let pull = motion.filter(|m| m.gesture == Gesture::Straps);
        for (i, side) in [1., -1.].into_iter().enumerate() {
            if !self.gear.shirt.is_empty() {
                self.cover[i] = (self.cover[i] + dt * (deposit - loss)).clamp(0., 1.);
            }
            if !self.gear.bag.is_empty() {
                self.cover[i + 2] =
                    (self.cover[i + 2] + dt * (1.18 * deposit - loss)).clamp(0., 1.);
            }
            let tug = pull.is_some_and(|m| m.pull(side) >= 0.6);
            if tug && !self.pulled[i] && !self.gear.bag.is_empty() {
                self.shed(i, side);
            }
            self.pulled[i] = tug;
        }
    }

    pub fn draw(&self, wind: Vec2, parts: &mut Vec<Part>) {
        let breeze = Vec3::new(wind.x, 0., wind.y);
        for c in &self.falling {
            let t = c.age;
            let position =
                c.origin + c.velocity * t + (breeze * 0.34 - Vec3::Y * 4.905) * t.powi(2);
            // Same translucent snow material as the ridge gusts. As the
            // clumps break up, soften their edges instead of leaving beads.
            let fade = 1. - smoothstep(0.26, 0.58, t);
            if fade < 0.005 {
                continue;
            }
            let r = c.radius * (1. + 0.5 * t);
            parts.push(Part {
                origin: position.extend(14. + 0.99 * fade).to_array(),
                x: [r, 0., 0., 0.94],
                y: [0., r * 0.72, 0., 0.97],
                z: [0., 0., r * 0.86, 1.],
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::weather::{conditions_at, MeteoParams, ScenarioId, Source};

    #[test]
    fn loose_snow_leaves_the_sole_then_settles() {
        let mut powder = Powder::default();
        powder.kick(Vec3::ZERO, 0., 0.);
        assert!(powder.falling.is_empty());
        powder.kick(Vec3::ZERO, 0., 1.);
        assert_eq!(powder.falling.len(), 12);
        assert!(powder
            .falling
            .iter()
            .all(|c| c.velocity.y > 0. && c.velocity.z < 0.));
        powder.advance(0.6, &cold(), 0., None);
        assert!(powder.falling.is_empty());
    }

    fn cold() -> Conditions {
        let id = ScenarioId::BeauFroid;
        let mut w = conditions_at(
            MeteoParams::v1(),
            &id.scenario().values,
            Source::Scenario(id),
            3100.,
        );
        w.t_c = -8.;
        w
    }

    fn dressed() -> Powder {
        let mut powder = Powder::default();
        powder.dress(
            Gear {
                shirt: "shell",
                hood: true,
                bag: "pack",
                bag_top: 1.58,
            },
            Mat4::IDENTITY,
            Mat4::IDENTITY,
        );
        powder
    }

    #[test]
    fn only_airborne_snow_builds_up_and_warmth_or_rain_removes_it() {
        let mut p = dressed();
        let mut w = cold();
        p.advance(15., &w, 0., None);
        assert_eq!(p.cover, [0.; 4]);
        p.advance(2., &w, 1., None);
        assert!(p.cover[2] > p.cover[0] && p.cover[0] > 0.);
        let after_gust = p.cover;
        w.snowing = true;
        w.snowfall_cm_h = 3.;
        p.advance(5., &w, 0., None);
        assert!(p.cover[0] > after_gust[0] && p.cover[2] < 1.);
        p.advance(50., &w, 0., None);
        assert_eq!(p.cover, [1.; 4]);
        w.t_c = 6.;
        w.snowing = false;
        p.advance(5., &w, 0., None);
        assert!(p.cover[0] < 1. && p.cover[0] > 0.);
        w.precip_mm_h = 4.;
        p.advance(3., &w, 0., None);
        assert_eq!(p.cover, [0.; 4]);
    }

    #[test]
    fn each_tug_releases_once_at_both_slow_and_fast_frame_rates() {
        for hz in [10, 60] {
            let mut p = dressed();
            let w = cold();
            p.advance(5., &w, 1., None);
            let mut bursts = vec![];
            for frame in 0..(2 * hz) {
                let seconds = frame as f32 / hz as f32;
                let motion = Motion {
                    gesture: Gesture::Straps,
                    seconds,
                };
                p.advance(1. / hz as f32, &w, 0., Some(motion));
                let fresh: Vec<_> = p.falling.iter().filter(|c| c.age == 0.).collect();
                if fresh.is_empty() {
                    continue;
                }
                let left = bursts.is_empty();
                assert!(fresh.iter().all(|c| (c.origin.x > 0.) == left));
                assert_eq!(fresh.len(), 30);
                if left {
                    assert!(p.cover[0] < 0.3 && p.cover[1] > 0.9);
                    assert!(p.cover[2] < 0.2 && p.cover[3] > 0.9);
                }
                bursts.push(seconds);
            }
            assert_eq!(bursts.len(), 2);
            assert!((bursts[1] - bursts[0] - 0.34).abs() <= 1. / hz as f32);
            assert!(p.falling.is_empty());
            assert!(p.cover.iter().all(|n| *n < 0.3 && *n > 0.));
        }
    }

    #[test]
    fn replacing_one_item_does_not_transfer_powder_or_clear_the_other() {
        let mut p = dressed();
        let w = cold();
        p.advance(5., &w, 1., None);
        let gear = Gear {
            shirt: "fleece",
            hood: false,
            ..p.gear
        };
        assert_eq!(
            p.dress(gear, Mat4::IDENTITY, Mat4::IDENTITY),
            [0., 0., 1., 1.]
        );
        p.advance(5., &w, 1., None);
        p.dress(Gear { bag: "", ..gear }, Mat4::IDENTITY, Mat4::IDENTITY);
        p.advance(
            0.1,
            &w,
            1.,
            Some(Motion {
                gesture: Gesture::Straps,
                seconds: 1.,
            }),
        );
        assert_eq!(p.cover, [1., 1., 0., 0.]);
        assert!(p.falling.is_empty());
        p.dress(Gear::default(), Mat4::IDENTITY, Mat4::IDENTITY);
        p.advance(5., &w, 1., None);
        assert_eq!(p.cover, [0.; 4]);
    }

    #[test]
    fn clumps_leave_the_moving_pack_fall_and_drift_then_expire() {
        let mut p = dressed();
        let w = cold();
        p.advance(5., &w, 1., None);
        p.advance(
            0.1,
            &w,
            0.,
            Some(Motion {
                gesture: Gesture::Collar,
                seconds: 1.,
            }),
        );
        assert!(p.falling.is_empty());
        p.advance(
            0.1,
            &w,
            0.,
            Some(Motion {
                gesture: Gesture::Straps,
                seconds: 1.,
            }),
        );
        let origin = p.falling[0].origin;
        p.dress(p.gear, Mat4::from_translation(Vec3::Z), Mat4::IDENTITY);
        p.advance(0.4, &w, 0., None);
        let mut parts = Vec::new();
        p.draw(Vec2::X * 8., &mut parts);
        let at = parts[0].origin;
        assert!(at[3] > 14. && at[3] < 15.);
        assert!(at[0] > origin.x + 0.4 && at[1] < origin.y && at[2] < origin.z);
        p.advance(0.2, &w, 0., None);
        assert!(p.falling.is_empty());
    }
}
