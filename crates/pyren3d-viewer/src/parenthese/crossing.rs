use super::*;

// Seconds along the film, with each change of trail inside a dark passage.
const TIMES: [f64; 8] = [0., 75., 155., 240., 325., 410., 500., 600.];

impl Journey {
    pub fn chapter(&self) -> (usize, f64) {
        Self::chapter_at(self.seconds())
    }
    pub(super) fn chapter_at(s: f64) -> (usize, f64) {
        let i = TIMES.partition_point(|&t| t <= s).clamp(1, 7) - 1;
        (i, (s - TIMES[i]) / (TIMES[i + 1] - TIMES[i]))
    }
    pub fn tunnel(&self) -> f64 {
        if self.story != Story::Crossing {
            return 0.;
        }
        TIMES[1..7]
            .iter()
            .map(|t| 1. - ease((self.seconds() - t).abs(), 1.5, 7.))
            .fold(0., f64::max)
    }
    pub(super) fn crossing_clock(&self) -> f64 {
        let (i, u) = self.chapter();
        let (ms, min) = [
            (1779082200000., 100.),
            (1791986400000., 90.),
            (1789042800000., 90.),
            (1768730400000., 150.),
            (1786557000000., 95.),
            (1786562700000., 70.),
            (1786566900000., 260.),
        ][i];
        ms + min * 60000. * u
    }
    // Unwrapped bearings allow a continuous revolution over the peak.
    // Each key is [bearing, distance, height, look up] in degrees and metres.
    pub fn flight(&self) -> [f64; 4] {
        let (i, u) = self.chapter();
        let keys = [
            [
                [90., 88., 57., 10.],
                [115., 10., 4., 0.],
                [38., 38., 24., 8.],
                [20., 4., 1., 0.],
            ],
            [
                [310., 7., 2., 0.],
                [268., 16., 6., 20.],
                [372., 47., 42., 5.],
                [412., 6., 2., 0.],
            ],
            [
                [110., 84., 65., 6.],
                [58., 35., 18., 0.],
                [24., 5., 1., 0.],
                [12., 8., 3., 1.],
            ],
            [
                [160., 6., 2., 3.],
                [210., 17., 7., 18.],
                [290., 62., 46., 5.],
                [334., 7., 3., 0.],
            ],
            [
                [-65., 9., 5., 0.],
                [55., 92., 81., 4.],
                [175., 145., 98., 16.],
                [295., 13., 5., 13.],
            ],
            [
                [398., 92., 58., 4.],
                [349., 42., 19., 8.],
                [293., 9., 4., 1.],
                [288., 5., 1., 0.],
            ],
            [
                [90., 19., 8., 0.],
                [100., 12., 5., 62.],
                [36., 7., 2., 1.],
                [70., 54., 35., 7.],
            ],
        ][i];
        // Come back from the sky just as the walker reaches the fire.
        let t = if i == 6 {
            if u <= 0.8 {
                u * 2.5
            } else {
                2. + (u - 0.8) * 5.
            }
        } else {
            u * 3.
        };
        let j = (t as usize).min(2);
        let f = ease(t - j as f64, 0., 1.);
        std::array::from_fn(|k| keys[j][k] + (keys[j + 1][k] - keys[j][k]) * f)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn passages_cover_every_jump_in_both_directions() {
        let trails =
            pyren3d_terrain::parse_trails(include_str!("../../assets/trails.geojson")).unwrap();
        let proj = LocalProjection::local_equirectangular(0.64, 42.69);
        let mut d = Journey::from_trails(Story::Crossing, &trails, proj).unwrap();
        for (i, t) in TIMES[..7].iter().enumerate() {
            d.seek(*t);
            assert_eq!(d.chapter(), (i, 0.));
            if i > 0 {
                assert_eq!(d.tunnel(), 1.);
                let arrival = d.position(0.);
                d.seek(t - 25.);
                assert!(d.ahead().distance(arrival) < 0.001);
                assert_eq!(d.chapter().0, i - 1);
                d.seek(t - 1.);
                assert_eq!(d.chapter().0, i - 1);
                assert_eq!(d.tunnel(), 1.);
            }
            d.seek(t + 15.);
            let start = d.position(0.);
            d.seek(t + 16.);
            assert!((1.4..2.2).contains(&start.distance(d.position(0.))));
            assert_eq!(d.tunnel(), 0.);
        }
        d.seek(600.);
        assert_eq!(d.chapter(), (6, 1.));
        assert!(d.paused);
        assert!(d.flight().iter().all(|v| v.is_finite()));
    }
}
