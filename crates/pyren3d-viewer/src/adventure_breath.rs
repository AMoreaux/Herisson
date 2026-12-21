//! Condensation on the walker's exhale, in real seconds like the gestures.
//! Each wisp leaves the moving head and disperses in world space.
use glam::{Mat4, Vec2, Vec3};
use pyren3d_terrain::{fauna::anatomy::Part, vegetation::smoothstep};

pub struct Air {
    pub temperature: f32,
    pub wind: Vec2,
    pub effort: f32,
    /// Signed like Motion::airflow. Positive values are inhalations.
    pub gesture: Option<f32>,
}

struct Wisp {
    origin: Vec3,
    jet: Vec3,
    drift: Vec3,
    age: f32,
    lifetime: f32,
    density: f32,
    spread: f32,
    curl: f32,
}

impl Wisp {
    fn draw(&self, parts: &mut Vec<Part>) {
        let t = self.age / self.lifetime;
        let opacity = self.density * smoothstep(0., 0.105, t) * (1. - t).powi(2);
        if opacity < 0.005 {
            return;
        }
        // Exhaled air loses its initial momentum as it warms the air
        // around it. Small eddies separate the outside of the plume.
        let lift = self.age * (0.055 + 0.18 * t);
        let (x, z) = (self.curl + 3. * t).sin_cos();
        let center = self.origin
            + self.jet * (1. - (-3.8 * self.age).exp())
            + self.drift
            + Vec3::Y * lift
            + Vec3::new(x, 0.5 * z, z) * (0.085 * t);
        let radius = 0.024 + self.spread * t.sqrt();
        crate::bivouac::vapor(
            parts,
            center,
            Vec3::new(radius, radius * 0.89, radius),
            0xeff8ff,
            opacity,
        );
    }
}

#[derive(Default)]
pub struct Breath {
    /// Final skinned head transform, supplied once per visible pose.
    pub head: Option<Mat4>,
    previous: Option<Vec3>,
    phase: f32,
    effort: f32,
    since: f32,
    curl: f32,
    wisps: Vec<Wisp>,
}

impl Breath {
    fn exhale(&mut self, dt: f32, air: &Air) -> f32 {
        // React promptly to a climb, recover more slowly at a stop.
        let target = air.effort.clamp(0., 1.);
        let delay = if target > self.effort { 1.6 } else { 6. };
        self.effort += (target - self.effort) * (1. - (-dt / delay).exp());
        if let Some(flow) = air.gesture {
            self.phase = 0.;
            return (-flow).max(0.);
        }
        self.phase = (self.phase + dt * (0.23 + 0.39 * self.effort)).fract();
        let release = ((self.phase - 0.39) / 0.61).clamp(0., 1.);
        (release * std::f32::consts::PI).sin().max(0.)
    }

    pub fn frame(&mut self, dt: f32, air: Option<Air>, parts: &mut Vec<Part>) {
        let Some((head, air)) = self.head.take().zip(air) else {
            *self = Self::default();
            return;
        };
        // runner.glb bind coordinates, just in front of the upper lip.
        let mouth = head.transform_point3(Vec3::new(0., 1.599, 0.118));
        let from = self.previous.replace(mouth).unwrap_or(mouth);
        if dt <= 0. || from.distance_squared(mouth) > 4. {
            self.wisps.clear();
            self.since = 0.;
            return;
        }
        let flow = self.exhale(dt, &air);
        let cold = 1. - smoothstep(-9., 9., air.temperature);
        let wind = Vec3::new(air.wind.x, 0., air.wind.y).clamp_length_max(15.);
        let breeze = wind.length() / 15.;
        for w in &mut self.wisps {
            w.age += dt;
            w.drift += wind * (dt * 0.21 * (1. - (-4. * w.age).exp()));
        }
        self.wisps.retain(|w| w.age < w.lifetime);
        // Fixed real-time emission with sub-frame mouth interpolation,
        // including slower mobile frames. Never emit on the intake.
        if flow * cold > 0.025 {
            let forward = head.transform_vector3(Vec3::Z).normalize_or_zero();
            let velocity = ((mouth - from) / dt).clamp_length_max(6.);
            self.since += dt;
            const INTERVAL: f32 = 1. / 24.;
            while self.since >= INTERVAL {
                self.since -= INTERVAL;
                self.curl = (self.curl + 2.4) % std::f32::consts::TAU;
                self.wisps.push(Wisp {
                    origin: mouth.lerp(from, self.since / dt),
                    jet: forward * (0.26 + 0.19 * flow + 0.13 * self.effort) + velocity * 0.22,
                    drift: Vec3::ZERO,
                    age: self.since,
                    lifetime: (0.55 + 0.85 * cold) * (1. - 0.58 * breeze),
                    density: cold * flow * (0.54 + 0.45 * self.effort),
                    spread: 0.113 + 0.07 * self.effort + 0.06 * breeze,
                    curl: self.curl,
                });
            }
        } else {
            self.since = 0.;
        }
        for w in &self.wisps {
            w.draw(parts);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::trail_mode::skeleton::gesture::{Gesture, Motion};

    fn cold() -> Air {
        Air {
            temperature: -10.,
            effort: 0.,
            wind: Vec2::ZERO,
            gesture: Some(-1.),
        }
    }

    fn emit(air: Air, head: Mat4, hz: u32) -> Vec<Part> {
        let mut b = Breath::default();
        let mut parts = Vec::new();
        for _ in 0..hz {
            b.head = Some(head);
            parts.clear();
            b.frame(1. / hz as f32, Some(Air { ..air }), &mut parts);
        }
        parts
    }

    fn opacity(parts: &[Part]) -> f32 {
        parts.iter().map(|p| p.origin[3] - 13.).sum()
    }

    #[test]
    fn only_the_two_exhalations_in_the_climb_emit() {
        let mut b = Breath::default();
        let mut parts = Vec::new();
        let mut starts = 0;
        let mut emitting = false;
        for i in 0..312 {
            let flow = Motion {
                gesture: Gesture::Breath,
                seconds: i as f32 / 60.,
            }
            .airflow();
            b.head = Some(Mat4::IDENTITY);
            parts.clear();
            b.frame(
                1. / 60.,
                Some(Air {
                    gesture: Some(flow),
                    ..cold()
                }),
                &mut parts,
            );
            if b.since > 0. {
                assert!(flow < 0.);
                starts += usize::from(!emitting);
                emitting = true;
            } else if flow >= 0. {
                emitting = false;
            }
            assert!(b.wisps.len() <= 34);
        }
        assert_eq!(starts, 2);
        b.frame(0.1, None, &mut Vec::new());
        assert!(b.wisps.is_empty());
    }

    #[test]
    fn temperature_controls_density_and_wind_carries_the_cloud_away() {
        let plume = |temperature, wind| {
            emit(
                Air {
                    temperature,
                    wind,
                    ..cold()
                },
                Mat4::IDENTITY,
                60,
            )
        };
        let calm = plume(-10., Vec2::ZERO);
        let cool = plume(2., Vec2::ZERO);
        assert!(opacity(&calm) > opacity(&cool) && !cool.is_empty());
        assert!(plume(12., Vec2::ZERO).is_empty());
        let east = plume(-10., Vec2::X * 13.);
        let west = plume(-10., -Vec2::X * 13.);
        assert!(east.len() < calm.len());
        assert!(east[0].origin[0] > 0.4 && west[0].origin[0] < -0.4);
        let turned = emit(
            cold(),
            Mat4::from_rotation_y(std::f32::consts::FRAC_PI_2),
            60,
        );
        assert!(calm[0].origin[2] > 0.4 && turned[0].origin[0] > 0.4);
        assert!((1.6..2.).contains(&turned[0].origin[1]));
        let mobile = emit(cold(), Mat4::IDENTITY, 20);
        assert!((opacity(&calm) - opacity(&mobile)).abs() < 0.05);
    }

    #[test]
    fn effort_deepens_and_accelerates_breath_then_eases_at_rest() {
        let count = |effort| {
            let mut b = Breath::default();
            let air = Air {
                gesture: None,
                effort,
                ..cold()
            };
            let mut cycles = 0;
            let mut last = 0.;
            for _ in 0..1200 {
                let flow = b.exhale(1. / 60., &air);
                cycles += usize::from(flow > 0. && last == 0.);
                last = flow;
            }
            (b, cycles)
        };
        let (mut b, hard) = count(1.);
        assert!(hard > count(0.).1 * 2);
        assert!(
            opacity(&emit(
                Air {
                    effort: 1.,
                    ..cold()
                },
                Mat4::IDENTITY,
                60
            )) > opacity(&emit(cold(), Mat4::IDENTITY, 60))
        );
        b.exhale(1., &cold());
        assert!(b.effort > 0.8);
        b.exhale(18., &cold());
        assert!(b.effort < 0.05);
    }

    #[test]
    fn a_turn_does_not_drag_old_wisps_and_a_transfer_clears_them() {
        let mut b = Breath::default();
        let mut parts = Vec::new();
        b.head = Some(Mat4::IDENTITY);
        b.frame(0.1, Some(cold()), &mut parts);
        let original = b.wisps[0].origin;
        b.head = Some(Mat4::from_translation(Vec3::X));
        b.frame(0.1, Some(cold()), &mut parts);
        assert_eq!(b.wisps[0].origin, original);
        b.head = Some(Mat4::from_translation(Vec3::Z * 300.));
        b.frame(0.1, Some(cold()), &mut parts);
        assert!(b.wisps.is_empty());
        b.head = Some(Mat4::IDENTITY);
        b.frame(0.1, None, &mut parts);
        assert!(b.previous.is_none());
    }
}
