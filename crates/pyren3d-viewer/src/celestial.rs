//! Mean J2000 equatorial directions to the viewer's east, up, north frame.
use glam::{DMat3, DVec3, Mat4};

pub const STARS: &[u8] = include_bytes!("../catalog/stars.dat");

fn local_frame(utc_ms: f64, lat: f64, lon: f64) -> (DMat3, f64) {
    let days = (utc_ms - 946_728_000_000.) / 86_400_000.;
    let t = days / 36525.;
    // Mean sidereal time, UTC approximates UT1. Keep the date in f64.
    // https://aa.usno.navy.mil/faq/GAST
    let sidereal = 280.46061837 + 360.98564736629 * days + 0.000387933 * t * t;
    let (s, c) = (sidereal + lon).to_radians().sin_cos();
    let (p, q) = lat.to_radians().sin_cos();
    let local = DMat3::from_cols(
        DVec3::new(-s, q * c, -p * c),
        DVec3::new(c, q * s, -p * s),
        DVec3::new(0., p, q),
    );
    (local, t)
}

pub fn sky_rotation(utc_ms: f64, lat: f64, lon: f64) -> Mat4 {
    let (local, t) = local_frame(utc_ms, lat, lon);
    // IAU 1976 precession from J2000 to the mean equator of date.
    let arc = |a: f64, b: f64, c: f64| ((a + (b + c * t) * t) * t / 3600.).to_radians();
    let zeta = arc(2306.2181, 0.30188, 0.017998);
    let z = arc(2306.2181, 1.09468, 0.018203);
    let theta = arc(2004.3109, -0.42665, -0.041833);
    let date =
        DMat3::from_rotation_z(z) * DMat3::from_rotation_y(-theta) * DMat3::from_rotation_z(zeta);
    Mat4::from_mat3((local * date).as_mat3())
}

#[derive(Clone, Copy, Default)]
pub struct Moon {
    /// Apparent local direction and angular radius in radians.
    pub disc: [f32; 4],
    /// Direction from the Moon to the Sun and illuminated fraction.
    pub light: [f32; 4],
}

/// Linear gains shared by both terrain styles. Matches NightLight in shader.wgsl.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
#[cfg_attr(target_arch = "wasm32", derive(bytemuck::Pod, bytemuck::Zeroable))]
pub struct NightLight {
    pub surface: f32,
    pub sky: f32,
    pub lunar_power: f32,
    pub beam: f32,
}

impl Moon {
    pub fn night_light(self, sun_y: f32, cloud: f32, adventure: bool) -> NightLight {
        use pyren3d_terrain::vegetation::smoothstep;

        // Share the visible disc with stars, reflections and cast moon shadows.
        // A thin crescent contributes very little, even high in the sky.
        let up = self.disc[1];
        let lunar_power = self.light[3].powi(3)
            * smoothstep(0., 0.22, up)
            * (1. - smoothstep(-0.15, -0.035, sun_y))
            * (1. - smoothstep(0.1, 0.98, cloud));
        // Fade from sunset to about ten degrees below the horizon. Keep
        // a little more sky than ground light so the skyline stays visible.
        let night = if adventure {
            smoothstep(0., 0.18, -sun_y)
        } else {
            0.
        };
        let clear = 1. - cloud;
        let moon = lunar_power * (0.4 + 0.6 * up.max(0.));
        let gain = |dark: f32| 1. + night * (dark - 1.);
        NightLight {
            surface: gain(0.024 + 0.026 * clear + 0.14 * moon),
            sky: gain(0.045 + 0.055 * clear + 0.18 * moon),
            lunar_power,
            beam: lunar_power * gain(0.28),
        }
    }
}

pub fn moon(utc_ms: f64, lat: f64, lon: f64, altitude_m: f64) -> Moon {
    let (local, t) = local_frame(utc_ms, lat, lon);
    // Orbital time (TT) runs about 69 s ahead of UTC for contemporary dates.
    let jd = 2_440_587.5 + (utc_ms + 69_184.) / 86_400_000.;
    let e = lunar_position::moon::geocentric_moon(jd);
    let (sl, cl) = e.longitude.sin_cos();
    let (sb, cb) = e.latitude.sin_cos();
    let tilt = lunar_position::nutation::mean_obliquity(t);
    let geo =
        local * DMat3::from_rotation_x(tilt) * DVec3::new(cb * cl, cb * sl, sb) * e.distance_km;

    // WGS84 observer in the same east/up/north frame. Horizontal parallax
    // approaches a degree at moonrise, several times the disc radius.
    let (s, c) = lat.to_radians().sin_cos();
    let e2 = 0.00669437999;
    let n = 6378.137 / (1. - e2 * s * s).sqrt();
    let eye = DVec3::new(
        0.,
        n * (1. - e2 * s * s) + altitude_m / 1000.,
        -n * e2 * s * c,
    );
    let ray = geo - eye;
    let radius = (1737.4 / ray.length()).asin();
    let geometric = ray.normalize();
    let sun = pyren3d_terrain::solar_position(utc_ms, lat, lon);
    let sun_dir = glam::Vec3::from_array(pyren3d_terrain::sun_direction(
        sun.azimuth_deg as f32,
        sun.elevation_deg as f32,
    ))
    .as_dvec3();
    let light = (sun_dir * 149_597_871. - geo).normalize();
    let fraction = (1. - light.dot(geometric)) * 0.5;
    // Standard horizon refraction, fading towards the zenith. Keep the
    // geometric ray for the phase so refraction cannot flip a thin crescent.
    let el = geometric.y.asin();
    let h = el.to_degrees().max(-1.);
    let bend = (1.02 / (h + 10.3 / (h + 5.11)).to_radians().tan() / 60.)
        .max(0.)
        .to_radians()
        * (el.to_degrees() + 2.).clamp(0., 1.);
    let az = geometric.x.atan2(geometric.z);
    let (up, flat) = (el + bend).sin_cos();
    let apparent = DVec3::new(az.sin() * flat, up, az.cos() * flat);
    Moon {
        disc: apparent.as_vec3().extend(radius as f32).to_array(),
        light: light.as_vec3().extend(fraction as f32).to_array(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use glam::Vec3;

    #[test]
    fn adventure_night_tracks_the_visible_moon_and_clouds() {
        // Same instant and direction as the disc drawn in the summer sky.
        let full = moon(1_785_283_200_000., 42.694, 0.622, 2344.);
        let new = moon(1_783_987_200_000., 42.694, 0.622, 2344.);
        let sample = |m: Moon, clouds| m.night_light(-0.4, clouds, true);
        let dark = sample(new, 0.);
        let bright = sample(full, 0.);
        let broken = sample(full, 0.5);
        let overcast = sample(full, 1.);
        assert!(dark.surface < 0.06 && dark.beam == 0.);
        assert!(bright.surface > 2. * dark.surface && bright.surface < 0.2);
        assert!(bright.sky > broken.sky && broken.sky > overcast.sky);
        assert!(bright.beam > broken.beam && broken.beam > overcast.beam);
        assert!(overcast.surface < dark.surface && overcast.beam == 0.);
        assert_eq!(overcast, sample(new, 1.));
        let mut low = full;
        low.disc[1] = 0.06;
        assert!(sample(low, 0.).surface < bright.surface);
        low.disc[1] = -0.1;
        assert_eq!(sample(low, 0.), dark);
        let mut crescent = full;
        crescent.light[3] = 0.12;
        assert!(sample(crescent, 0.).surface < dark.surface * 1.02);
    }

    #[test]
    fn adventure_dusk_fades_continuously_and_leaves_day_and_other_modes_alone() {
        let m = Moon::default();
        for light in [m.night_light(0., 1., true), m.night_light(-0.5, 1., false)] {
            assert_eq!((light.surface, light.sky), (1., 1.));
        }
        let mut previous = 1.;
        for step in 0..=200 {
            let light = m.night_light(-(step as f32) / 1000., 0.5, true);
            assert!(light.surface <= previous && previous - light.surface < 0.02);
            previous = light.surface;
        }
        assert!(previous < 0.05);
    }

    #[test]
    fn catalog_matches_summer_and_winter_sky_in_the_pyrenees() {
        // Independent Astropy ICRS -> AltAz, 2344 m, no refraction.
        // UTC 2026-07-14 00:00 and 2026-01-14 22:00.
        assert_eq!(STARS.len(), 8920 * 16);
        let summer = sky_rotation(1_783_987_200_000., 42.694, 0.622);
        let winter = sky_rotation(1_768_428_000_000., 42.694, 0.622);
        for (name, ra, dec, july, january) in [
            (
                "Polaris",
                0.662287,
                1.557953,
                (0.7795, 42.4369),
                (359.4708, 43.1793),
            ),
            (
                "Sirius",
                1.767795,
                -0.291751,
                (23.0755, -62.4264),
                (161.8567, 28.6328),
            ),
            (
                "Dubhe",
                2.896065,
                1.077759,
                (335.3596, 22.9756),
                (38.1716, 40.4754),
            ),
            (
                "Vega",
                4.873563,
                0.676903,
                (252.8697, 79.4018),
                (348.6936, -7.4548),
            ),
        ] {
            let (a, d) = STARS
                .chunks_exact(16)
                .map(|row| {
                    (
                        f32::from_le_bytes(row[..4].try_into().unwrap()),
                        f32::from_le_bytes(row[4..8].try_into().unwrap()),
                    )
                })
                .find(|(a, d)| (a - ra).abs() < 0.00001 && (d - dec).abs() < 0.00001)
                .unwrap();
            let eq = Vec3::new(a.cos() * d.cos(), a.sin() * d.cos(), d.sin());
            for (rotation, (az, alt)) in [(summer, july), (winter, january)] {
                let v = rotation.transform_vector3(eq);
                assert!(
                    (v.x.atan2(v.z).to_degrees().rem_euclid(360.) - az).abs() < 0.06,
                    "{name} azimuth"
                );
                assert!(
                    (v.y.asin().to_degrees() - alt).abs() < 0.02,
                    "{name} altitude"
                );
            }
        }
    }

    #[test]
    fn lunar_phases_and_positions_follow_the_observer() {
        // Astropy get_body at the same viewpoint, UTC 2026. Elevations
        // include a small allowance for refraction above the horizon.
        for (unix, az, el, fraction) in [
            (1783987200., 4.6101, -22.0159, 0.0029),
            (1784664000., 212.4076, 23.0995, 0.5361),
            (1785283200., 185.4863, 23.3226, 0.9953),
            (1785974400., 79.1684, 17.6483, 0.5068),
            (1767398400., 198.7966, 74.1653, 0.996),
        ] {
            let m = moon(unix * 1000., 42.694, 0.622, 2344.);
            let [x, y, z, r] = m.disc;
            let bearing = x.atan2(z).to_degrees().rem_euclid(360.);
            assert!((bearing - az).abs() < 0.12, "{bearing} vs {az}");
            assert!(
                (y.asin().to_degrees() - el).abs() < 0.12,
                "{} vs {el}",
                y.asin().to_degrees()
            );
            assert!((m.light[3] - fraction).abs() < 0.003);
            assert!((0.23..0.30).contains(&r.to_degrees()));
        }
    }

    #[test]
    fn upper_limb_crosses_open_horizon_at_rise_and_set() {
        // 29 July 2026, UTC. Reference crossings with 34 arcmin refraction.
        let visible = |unix| {
            let [_, y, _, r] = moon(unix * 1000., 42.694, 0.622, 2344.).disc;
            y.asin() + r > 0.
        };
        for (time, rising) in [(1785353580., true), (1785298560., false)] {
            assert_ne!(visible(time - 120.), rising);
            assert_eq!(visible(time + 120.), rising);
        }
    }

    #[test]
    fn sidereal_day_returns_to_same_direction() {
        let start = 1_783_987_200_000.;
        let direction = |ms| sky_rotation(start + ms, 42.65, 0.63).transform_vector3(Vec3::X);
        assert!(direction(0.).distance(direction(86164091.)) < 0.00001);
        assert!(direction(0.).distance(direction(86400000.)) > 0.017);
    }
}
