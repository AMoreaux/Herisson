//! Mean J2000 equatorial directions to the viewer's east, up, north frame.
use glam::{DMat3, DVec3, Mat4};

pub const STARS: &[u8] = include_bytes!("../catalog/stars.dat");

pub fn sky_rotation(utc_ms: f64, lat: f64, lon: f64) -> Mat4 {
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
    // IAU 1976 precession from J2000 to the mean equator of date.
    let arc = |a: f64, b: f64, c: f64| ((a + (b + c * t) * t) * t / 3600.).to_radians();
    let zeta = arc(2306.2181, 0.30188, 0.017998);
    let z = arc(2306.2181, 1.09468, 0.018203);
    let theta = arc(2004.3109, -0.42665, -0.041833);
    let date =
        DMat3::from_rotation_z(z) * DMat3::from_rotation_y(-theta) * DMat3::from_rotation_z(zeta);
    Mat4::from_mat3((local * date).as_mat3())
}

#[cfg(test)]
mod tests {
    use super::*;
    use glam::Vec3;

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
    fn sidereal_day_returns_to_same_direction() {
        let start = 1_783_987_200_000.;
        let direction = |ms| sky_rotation(start + ms, 42.65, 0.63).transform_vector3(Vec3::X);
        assert!(direction(0.).distance(direction(86164091.)) < 0.00001);
        assert!(direction(0.).distance(direction(86400000.)) > 0.017);
    }
}
