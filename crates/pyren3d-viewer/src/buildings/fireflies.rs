//! Ephemeral meadow lights, separate from wildlife sightings.
use glam::{Vec2, Vec3, Vec3Swizzles};
use pyren3d_terrain::{
    fantome::tz::paris_civil,
    vegetation::{smoothstep, CandidateRng},
    weather::Conditions,
};

pub const LIMIT: usize = 160;

/// Civil time excludes dawn even when it has the same light as dusk.
pub fn activity(ms: f64, sun: f32, weather: &Conditions) -> f32 {
    let local = paris_civil((ms / 1000.) as i64);
    if !(6..=8).contains(&local.mo)
        || weather.precip_mm_h > 0.
        || weather.snowing
        || weather.fresh_snow
    {
        return 0.;
    }
    let hour = ((local.h + 6) % 24) as f32 + local.mi as f32 / 60.;
    let evening = smoothstep(0., 2., hour) * (1. - smoothstep(5., 7., hour));
    let warm = smoothstep(11., 18., weather.t_c as f32);
    let calm = 1. - smoothstep(2., 6., weather.wind_mps as f32);
    evening * warm * calm * (1. - smoothstep(-6., 1., sun))
}

/// World-anchored cells keep the dance continuous as the observer moves.
/// A zero clock freezes both motion and pulses for reduced motion.
pub fn swarm(
    eye: Vec3,
    time: f32,
    activity: f32,
    meadow: impl Fn(Vec2) -> Option<f32>,
    points: &mut Vec<[f32; 4]>,
) {
    if activity <= 0. {
        return;
    }
    let cell = (eye.xz() / 3.).floor().as_ivec2();
    let start = points.len();
    for z in cell.y - 7..=cell.y + 7 {
        for x in cell.x - 7..=cell.x + 7 {
            let mut rng = CandidateRng::new(0xf1ef_17e5, x as u32, z as u32);
            let phase = rng.next_f32() * std::f32::consts::TAU;
            let turn = phase + time * (0.35 + 0.53 * rng.next_f32());
            let home = Vec2::new(x as f32 + rng.next_f32(), z as f32 + rng.next_f32()) * 3.;
            let p = home + Vec2::new(turn.sin(), (1.37 * turn).cos()) * 0.56;
            let d = p.distance(eye.xz());
            if !(0.6..20.).contains(&d) {
                continue;
            }
            let pulse = (phase + time * (1.15 + 1.3 * rng.next_f32())).sin();
            let brightness = activity
                * smoothstep(-0.25, 0.94, pulse)
                * smoothstep(0.6, 2., d)
                * (1. - smoothstep(12., 20., d));
            if brightness < 0.025 {
                continue;
            }
            let Some(y) = meadow(p) else { continue };
            let lift = 0.32 + 0.93 * rng.next_f32() + 0.18 * (turn * 1.63).sin();
            // Values above two distinguish these from headlamps and windows.
            points.push([p.x, y + lift, p.y, 2. + brightness]);
            if points.len() - start >= LIMIT {
                return;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::{
        fantome::tz::paris_to_utc,
        weather::{conditions_at, MeteoParams, ScenarioId, Source},
    };

    #[test]
    fn only_warm_summer_evenings_without_rain_or_strong_wind() {
        let id = ScenarioId::Chaud;
        let mut c = conditions_at(
            MeteoParams::v1(),
            &id.scenario().values,
            Source::Scenario(id),
            1900.,
        );
        let at = |month, hour| paris_to_utc(2026, month, 14, hour, 0) as f64 * 1000.;
        let evening = at(7, 22);
        let full = activity(evening, -8., &c);
        assert!(full > 0.5);
        assert!(activity(evening, -2., &c) < full);
        assert_eq!(activity(evening, 5., &c), 0.);
        assert_eq!(activity(at(7, 5), -8., &c), 0.);
        assert_eq!(activity(at(12, 22), -8., &c), 0.);
        assert_eq!(activity(at(7, 2), -8., &c), 0.);
        c.wind_mps = 7.;
        assert_eq!(activity(evening, -8., &c), 0.);
        c.wind_mps = 1.;
        c.precip_mm_h = 0.1;
        assert_eq!(activity(evening, -8., &c), 0.);
        c.precip_mm_h = 0.;
        c.t_c = 9.;
        assert_eq!(activity(evening, -8., &c), 0.);
    }

    #[test]
    fn world_anchored_and_grounded_with_a_stationary_reduced_motion_pose() {
        let draw = |t| {
            let mut lights = vec![];
            swarm(
                Vec3::ZERO,
                t,
                1.,
                |p| (p.x > 0.).then_some(1800.),
                &mut lights,
            );
            lights
        };
        let lights = draw(0.);
        assert!(!lights.is_empty() && lights.len() <= LIMIT);
        assert!(lights
            .iter()
            .all(|p| p[0] > 0. && (1800.1..1801.5).contains(&p[1]) && (2.0..=3.0).contains(&p[3])));
        assert_eq!(lights, draw(0.));
        assert_ne!(lights, draw(1.));
        swarm(Vec3::ZERO, 0., 0., |_| panic!("inactive"), &mut vec![]);
    }
}
