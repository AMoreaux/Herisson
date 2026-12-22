//! Sporadic meteors and the annual Perseid shower in the local sky.
use glam::{Mat4, Vec3};
use pyren3d_terrain::{civil_from_days, days_from_civil, vegetation::CandidateRng};

const EMPTY: [[f32; 4]; 2] = [[0.; 4]; 2];
const SPORADIC: f32 = 0.06;

fn perseids(scene_ms: f64, rotation: Mat4) -> (f32, Vec3) {
    // IMO meteor shower calendar, 007 PER. Approximate the yearly peak
    // and radiant drift, not the exact outburst time of a given year.
    let days = scene_ms / 86_400_000.;
    let year = civil_from_days(days.floor() as i64).0;
    let offset = (days - days_from_civil(year, 8, 13) as f64) as f32;
    if !(-27.0..12.0).contains(&offset) {
        return (0., Vec3::ZERO);
    }
    let ra = (48. + 1.4 * offset).to_radians();
    let dec = (58. + 0.25 * offset).to_radians();
    let radiant = rotation.transform_vector3(Vec3::new(
        ra.cos() * dec.cos(),
        ra.sin() * dec.cos(),
        dec.sin(),
    ));
    let distance = (offset - 0.125).abs();
    let activity = 0.76 * (-distance / 1.45).exp() + 0.24 * (-distance / 6.).exp();
    (activity * radiant.y.max(0.), radiant)
}

fn direction(rng: &mut CandidateRng) -> Vec3 {
    let az = rng.next_f32() * std::f32::consts::TAU;
    let up = 0.22 + 0.77 * rng.next_f32();
    let flat = (1. - up * up).sqrt();
    Vec3::new(az.sin() * flat, up, az.cos() * flat)
}

/// Short story only. A few longer streaks cross the field of view during
/// the three upward camera movements. Their clock follows pause and seek.
pub fn story(seconds: f64, heading: f32, pitch: f32) -> [[f32; 4]; 2] {
    let beats = [
        77., 84., 87., 96., 166., 173., 175., 182., 192., 241., 244., 250., 254.,
    ];
    let Some(i) = beats.iter().rposition(|&s| s <= seconds) else {
        return EMPTY;
    };
    let t = (seconds - beats[i]) as f32;
    if t >= 1. {
        return EMPTY;
    }
    let yaw = heading.to_radians();
    let elevation = (pitch + [-3., 7., -7., 3.][i % 4])
        .clamp(15., 76.)
        .to_radians();
    let side = Vec3::new(yaw.cos(), 0., -yaw.sin());
    let forward = Vec3::new(yaw.sin(), 0., yaw.cos());
    let center = forward * elevation.cos() + Vec3::Y * elevation.sin();
    let up = Vec3::Y * elevation.cos() - forward * elevation.sin();
    let tangent = (side * if i % 2 == 0 { 1. } else { -1. } - up * 0.55).normalize();
    let (s, c) = ((t - 0.5) * 0.63).sin_cos();
    let light = 3.5 * (t * 7.).min(1.) * ((1. - t) * 3.).min(1.);
    [
        (center * c + tangent * s).extend(light).to_array(),
        (tangent * c - center * s)
            .extend((t * 0.6).min(0.19))
            .to_array(),
    ]
}

/// One candidate per three real seconds, with a randomized start. The
/// scene clock controls the shower, never the speed of a streak. Sampling
/// a slot directly avoids bursts after a suspended tab or a time jump.
pub fn meteor(now_ms: f64, scene_ms: f64, rotation: Mat4) -> [[f32; 4]; 2] {
    streak(now_ms, scene_ms, rotation, false)
}

/// An active shower shares a radiant, candidate slots and timing across the party.
pub fn shower(now_ms: f64, scene_ms: f64, rotation: Mat4) -> [[f32; 4]; 2] {
    streak(now_ms, scene_ms, rotation, true)
}
fn streak(now_ms: f64, scene_ms: f64, rotation: Mat4, shower: bool) -> [[f32; 4]; 2] {
    let period = if shower { 1250. } else { 3000. };
    let slot = (now_ms / period).floor() as u64;
    let mut rng = CandidateRng::new(0x5a17_2026, (slot >> 32) as u32, slot as u32);
    let elapsed =
        now_ms.rem_euclid(period) as f32 * 0.001 - (period as f32 * 0.001 - 0.9) * rng.next_f32();
    let duration = 0.46 + 0.41 * rng.next_f32();
    let age = elapsed / duration;
    if !(0.0..1.0).contains(&age) {
        return EMPTY;
    }
    let chance = rng.next_f32();
    let origin = direction(&mut rng);
    let radiant = if shower {
        let az = (scene_ms / 86400000.) as f32 * 0.73;
        Vec3::new(0.6 * az.sin(), 0.8, 0.6 * az.cos())
    } else if chance < SPORADIC {
        direction(&mut rng)
    } else {
        let (activity, radiant) = perseids(scene_ms, rotation);
        // Heightened cadence for short viewing sessions.
        if chance >= SPORADIC + 0.72 * activity {
            return EMPTY;
        }
        radiant
    };
    // Great circle away from the radiant, foreshortened near it.
    let tangent = origin * origin.dot(radiant) - radiant;
    let speed = tangent.length();
    if speed < 0.08 {
        return EMPTY;
    }
    let tangent = tangent / speed;
    let angle = age * speed * (0.24 + 0.34 * rng.next_f32());
    let (s, c) = angle.sin_cos();
    let head = c * origin + s * tangent;
    let forward = c * tangent - s * origin;
    let brightness =
        (0.65 + 2.6 * rng.next_f32().powi(3)) * (age * 10.).min(1.) * ((1. - age) * 2.8).min(1.);
    [
        head.extend(brightness).to_array(),
        forward.extend(angle.min(0.19 * speed)).to_array(),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::celestial::sky_rotation;
    use glam::Vec4;

    const PEAK: f64 = 1_786_586_400_000.; // 13 August 2026 02:00 UTC

    #[test]
    fn short_story_streak_crosses_the_sky_and_fades() {
        assert_eq!(story(70., 180., 45.), EMPTY);
        let [head, path] = story(84.5, 180., 45.).map(Vec4::from_array);
        assert!(head.y > 0. && head.w > 1.);
        assert!(head.truncate().dot(path.truncate()).abs() < 1e-5);
        assert_eq!(story(85., 180., 45.), EMPTY);
    }
    #[test]
    fn adventure_shower_is_visible_even_outside_the_perseids() {
        let start = PEAK - 90. * 86_400_000.;
        let sky = sky_rotation(start, 42.694, 0.622);
        let visible = (0..600)
            .filter(|i| {
                let dt = f64::from(*i) * 100.;
                shower(start + dt, start + 6. * dt, sky) != EMPTY
            })
            .count();
        assert!(visible > 150);
    }
    #[test]
    fn perseids_peak_in_august_but_sporadic_meteors_remain() {
        let sky = sky_rotation(PEAK, 42.694, 0.622);
        let activity = |day: f64| perseids(PEAK + day * 86_400_000., sky).0;
        assert!(activity(0.) > 0.6);
        for day in [-10., 5.] {
            assert!(activity(day) > 0. && activity(day) < activity(0.) * 0.25);
        }
        assert_eq!(activity(-28.), 0.);
        assert_eq!(activity(12.), 0.);
        let count = |scene| {
            (0..36000)
                .filter(|i| meteor(PEAK + f64::from(*i) * 100., scene, sky) != EMPTY)
                .count()
        };
        let ordinary = count(PEAK - 90. * 86_400_000.);
        assert!(ordinary > 0 && count(PEAK) > 5 * ordinary);
    }

    #[test]
    fn a_streak_recedes_from_perseus_then_vanishes_in_real_time() {
        let t = 1_786_586_469_724.;
        let sample = |delta: f64, rate: f64| {
            let scene = t + delta * rate;
            let sky = sky_rotation(scene, 42.694, 0.622);
            meteor(t + delta, scene, sky)
        };
        let radiant = perseids(t, sky_rotation(t, 42.694, 0.622)).1;
        for rate in [1., 600.] {
            let [head, path] = sample(0., rate);
            let dir = Vec4::from_array(head).truncate();
            let tangent = Vec4::from_array(path).truncate();
            assert!(head[3] > 0. && path[3] > 0.);
            assert!(dir.dot(tangent).abs() < 1e-5);
            assert!(tangent.dot(radiant) < 0.);
            let later = Vec4::from_array(sample(100., rate)[0]).truncate();
            assert!(later.dot(tangent) > 0.);
            assert_eq!(sample(-400., rate), EMPTY);
            assert_eq!(sample(320., rate), EMPTY);
        }
    }
}
