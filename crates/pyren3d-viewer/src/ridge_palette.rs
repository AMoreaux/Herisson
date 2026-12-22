//! Linear RGB for Illustré. Resolve the solar palette once per frame.
use glam::{vec3, Vec3};
use pyren3d_terrain::Lighting;

fn ramp(low: f32, high: f32, value: f32) -> f32 {
    let t = ((value - low) / (high - low)).clamp(0., 1.);
    t * t * (3. - 2. * t)
}

pub fn palette(light: &Lighting, cloud: f32) -> [[f32; 4]; 5] {
    let [east, height, _] = light.direction;
    let morning = ramp(-0.45, 0.45, east);
    let twilight = ramp(-0.15, 0.04, height);
    let day = ramp(0.06, 0.52, height);
    let noon = ramp(0.45, 0.90, height);
    let blend = |night: Vec3, dusk: Vec3, dawn: Vec3, low: Vec3, high: Vec3| {
        night
            .lerp(dusk.lerp(dawn, morning), twilight)
            .lerp(low, day)
            .lerp(high, noon)
    };
    let top = blend(
        vec3(0.006, 0.011, 0.046),
        vec3(0.068, 0.028, 0.205),
        vec3(0.095, 0.108, 0.41),
        vec3(0.024, 0.185, 0.46),
        vec3(0.008, 0.205, 0.45),
    );
    let rim = blend(
        vec3(0.082, 0.092, 0.21),
        vec3(1.0, 0.375, 0.105),
        vec3(1.0, 0.54, 0.41),
        vec3(0.98, 0.815, 0.595),
        vec3(1.0, 0.91, 0.67),
    );
    let mist = blend(
        vec3(0.046, 0.057, 0.145),
        vec3(0.38, 0.115, 0.32),
        vec3(0.42, 0.31, 0.54),
        vec3(0.205, 0.35, 0.65),
        vec3(0.132, 0.40, 0.62),
    );
    // The weather model already dims the sky. Clouds also soften the
    // contrast between skylight and sunlight on the mountain faces.
    let cover = cloud.clamp(0., 1.);
    let weather = cover * (0.32 + 0.64 * twilight);
    let sky = |paint: Vec3, model: [f32; 3]| {
        paint.lerp(Vec3::from(model) * vec3(0.67, 0.76, 0.88), weather)
    };
    let fog = Vec3::from(light.palette.fog) * (0.15 + 0.85 * twilight);
    let neutral = Vec3::ONE;
    let shade = blend(
        neutral,
        vec3(1.21, 0.78, 1.18),
        vec3(1.02, 0.98, 1.36),
        vec3(0.82, 0.94, 1.18),
        vec3(0.78, 1.02, 1.12),
    );
    let sun = blend(
        neutral,
        vec3(1.34, 0.94, 0.68),
        vec3(1.25, 1.04, 0.97),
        vec3(1.11, 1.02, 0.91),
        neutral,
    );
    // Resolve the shared face lighting once per frame. Keep night vision,
    // the last alpenglow and the weather model under solid cloud intact.
    let contrast = ramp(0.0, 0.10, height) * (1. - ramp(0.40, 0.97, cover));
    let amber = contrast * (1. - ramp(0.12, 0.65, height));
    [
        sky(top, light.palette.zenith).extend(day).to_array(),
        sky(rim, light.palette.horizon)
            .extend(twilight * (1. - day) * (1. - cover))
            .to_array(),
        mist.lerp(fog, cover)
            .extend(0.00023 - 0.00014 * day + contrast * 0.00007)
            .to_array(),
        shade.lerp(neutral, cover).extend(contrast).to_array(),
        sun.lerp(neutral, cover).extend(amber).to_array(),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::{light_for, realtime_palette};

    fn sample(az: f32, el: f32, cloud: f32) -> [[f32; 4]; 5] {
        palette(&light_for(az, el, realtime_palette(el, az)), cloud)
    }

    #[test]
    fn dawn_is_cooler_than_sunset_and_noon_is_clearer() {
        let dawn = sample(90., 5., 0.);
        let dusk = sample(270., 5., 0.);
        assert!(dawn[1][2] > dusk[1][2]);
        assert!(dawn[4][2] > dusk[4][2]);
        assert!(sample(180., 65., 0.)[2][3] < dawn[2][3]);
    }

    #[test]
    fn overcast_removes_grazing_light_and_material_tints() {
        let p = sample(90., 4., 1.);
        assert_eq!(p[1][3], 0.);
        assert_eq!(p[3], [1., 1., 1., 0.]);
        assert_eq!(p[4], p[3]);
    }

    #[test]
    fn face_contrast_tracks_sun_and_softens_in_cloud() {
        let noon = sample(180., 65., 0.);
        let low = sample(270., 6.5, 0.);
        assert_eq!(sample(180., -6., 0.)[3][3], 0.);
        assert_eq!(noon[3][3], 1.);
        assert_eq!(noon[4][3], 0.);
        assert_eq!(low[4][3], 1.);
        let cloudy = sample(270., 6.5, 0.7);
        assert!(cloudy[4][3] > 0. && cloudy[4][3] < low[4][3]);
    }

    #[test]
    fn colors_are_continuous_across_north_and_the_horizon() {
        for (az, el) in [(0., -4.), (90., 0.), (270., 0.), (180., 65.)] {
            let a = sample(az - 0.001, el - 0.001, 0.3);
            let b = sample(az + 0.001, el + 0.001, 0.3);
            for (x, y) in a.into_iter().flatten().zip(b.into_iter().flatten()) {
                assert!((x - y).abs() < 0.001);
            }
        }
    }
}
