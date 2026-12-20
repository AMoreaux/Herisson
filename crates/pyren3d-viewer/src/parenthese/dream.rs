use super::*;

pub const RISE: f64 = 43.;
pub const TAKEOFF: f64 = 84.;
pub const SHORE: f64 = 131.;
pub const RETURN: f64 = 218.;

impl Journey {
    pub(super) fn dream(trails: &[Trail], projection: LocalProjection) -> Option<Self> {
        let local = |lon, lat| {
            let (x, z) = projection.to_local(lon, lat);
            DVec2::new(x, z)
        };
        let mut points = vec![local(0.64994, 42.67871) + DVec2::X * 1.95];
        let path = trails.iter().find(|way| way.osm_id == 177363995)?;
        points.extend(path.coords.iter().map(|&(x, y)| local(x, y)));
        // From the last bend only the camera travels on, to the western bank.
        let bend = *points.last()?;
        let shore = local(0.65604, 42.67824);
        points.extend((1..=10).map(|i| bend.lerp(shore, i as f64 / 10.)));
        Self::new(Story::Dream, points)
    }

    pub(super) fn dream_distance(&self, s: f64) -> f64 {
        let length = self.line.last().unwrap().0;
        let bend = self.line[self.line.len() - 11].0;
        if s >= RETURN {
            0.
        } else if s < TAKEOFF {
            bend * ((s - RISE) / (TAKEOFF - RISE)).clamp(0., 1.)
        } else {
            bend + (length - bend) * ease(s, TAKEOFF, SHORE)
        }
    }

    // Camera bearing, distance from subject, elevation and tilt above the
    // sight line. The return to camp happens behind the opaque star field.
    pub fn dream_camera(&self) -> [f64; 4] {
        let s = self.seconds();
        let keys = [
            (0., [202., 8., 3., 0.]),
            (14., [178., 4., 0.6, 0.]),
            (26., [144., 4., 0.4, 38.]),
            (39., [122., 4., 0.4, 32.]),
            (49., [147., 6., 1.4, 3.]),
            (69., [132., 11., 4., 3.]),
            (84., [99., 19., 14., 6.]),
            (102., [68., 46., 58., 4.]),
            (119., [96., 18., 24., 0.]),
            (131., [90., 5., 8., -6.]),
            (146., [92., 1., 0.3, -9.]),
            (157., [92., 1., 0., -52.]),
            (RETURN, [194., 3., 0.2, -4.]),
            (266., [194., 3., 0.2, -4.]),
            (280., [163., 5., 1.4, -3.]),
            (300., [129., 24., 15., 2.]),
        ];
        let i = keys
            .partition_point(|(at, _)| *at < s)
            .clamp(1, keys.len() - 1);
        let (a, p) = keys[i - 1];
        let (b, q) = keys[i];
        let u = ease(s, a, b);
        std::array::from_fn(|j| p[j] + (q[j] - p[j]) * u)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dream_leaves_the_walker_at_the_bend_and_returns_to_the_same_fire() {
        let trails =
            pyren3d_terrain::parse_trails(include_str!("../../assets/trails.geojson")).unwrap();
        let proj = LocalProjection::local_equirectangular(0.64, 42.69);
        let mut d = Journey::from_trails(Story::Dream, &trails, proj).unwrap();
        let fire = d.position(0.);
        d.paused = false;
        for i in 0..300 {
            d.seek(i as f64);
            assert_eq!(d.walking(), (RISE..TAKEOFF).contains(&(i as f64)));
            assert!(d.dream_camera().into_iter().all(f64::is_finite));
            if d.walking() {
                assert!(d.position(0.).distance(d.position_at(i as f64 + 1., 0.)) < 2.1);
            }
        }
        d.seek(120.);
        let (x, z) = proj.to_local(0.65604, 42.67824);
        assert!(d.ahead().distance(DVec2::new(x, z)) < 0.01);
        d.seek(300.);
        assert!(d.paused);
        assert_eq!(fire, d.position(0.));
    }
}
