//! One unbroken flight. Time, east/north metres in the Maladeta DEM,
// altitude MSL, unwrapped compass bearing and pitch in degrees.
use super::*;
use pyren3d_terrain::weather::openmeteo::CellValues;

#[rustfmt::skip]
const KEYS: &[[f64; 6]] = &[
    // La Besurta, skimming the meadow beneath the bats.
    [0., 2635., 2199., 1859.3, 89., 0.],
    [5., 2653., 2197., 1860., 98., 6.],
    [9., 2688., 2192., 1869., 105., 13.],
    [13., 2751., 2161., 1910., 131., 5.],
    // Follow the headlamps uphill, bank around the lit face of La Renclusa.
    [19., 2923., 1942., 1970., 152., -7.],
    [24., 3060., 1640., 2047., 174., -12.],
    [30., 3102., 1280., 2134., 203., -6.],
    [34., 3003., 1122., 2156., 218., -7.],
    [38., 2965., 1070., 2148., 222., -5.],
    [41., 2945., 1057., 2149., 206., -7.],
    [45., 2908., 1028., 2181., 153., 8.],
    // Maladeta, Aneto and a storm beyond the ridge.
    [50., 2764., 585., 2470., 182., 12.],
    [57., 2475., -521., 2920., 196., 8.],
    [64., 2104., -1470., 3292., 155., -7.],
    [72., 2670., -2490., 3495., 130., -9.],
    [79., 3300., -3010., 3450., 130., -18.],
    [84., 3650., -3390., 3525., 212., -6.],
    [91., 3515., -3110., 3610., 298., 2.],
    [98., 2840., -2160., 3580., 338., 1.],
    // Turn north and look up into the Perseids before crossing the pass.
    [105., 2250., -850., 3490., 346., -14.],
    [114., 1830., 891., 3220., 365., 13.],
    [122., 1570., 2420., 3070., 384., 36.],
    [129., 1540., 3420., 2880., 362., -8.],
    [134., 1520., 3840., 2810., 431., -14.],
    [140., 1970., 4150., 2500., 399., -22.],
    // Across the Boums to the windows of Vénasque and back over the water.
    [145., 2155., 4310., 2310., 375., -17.],
    [150., 2222., 4407., 2259., 345., -8.],
    [154., 2227., 4443., 2254., 317., -10.],
    [158., 2213., 4453., 2252., 328., -6.],
    [162., 2192., 4451., 2256., 286., -8.],
    [167., 2158., 4413., 2264., 214., -14.],
    [173., 2150., 4381., 2257., 138., 2.],
    [178., 2164., 4373., 2251., 62., 9.],
    [180., 2166., 4374., 2250., 50., 10.],
];

pub struct Shot {
    pub point: DVec2,
    pub altitude: f64,
    pub bearing: f64,
    pub pitch: f64,
}

// Shape-preserving Hermite tangents. Match speed on either side of a key
// even when braking sharply near a roof, and never overshoot a summit.
fn tangent(a: f64, b: f64) -> f64 {
    if a * b <= 0. {
        0.
    } else {
        2. * a * b / (a + b)
    }
}

impl Journey {
    pub(super) fn firefly(trails: &[Trail], projection: LocalProjection) -> Option<Self> {
        let dem = LocalProjection::local_equirectangular(0.615, 42.66);
        let line = KEYS
            .iter()
            .map(|&[t, x, z, ..]| {
                let (lon, lat) = dem.to_wgs84(x, z);
                let (x, z) = projection.to_local(lon, lat);
                (t, DVec2::new(x, z))
            })
            .collect();
        let mut journey = Self::with_line(Story::Firefly, line);
        // Only the two parties on foot follow OSM ways.
        let ascent = trails.iter().find(|way| way.osm_id == 175572128)?;
        let points = ascent
            .coords
            .iter()
            .map(|&(lon, lat)| {
                let (x, z) = projection.to_local(lon, lat);
                DVec2::new(x, z)
            })
            .collect();
        journey.legs.push(Self::new(Story::Firefly, points)?.line);
        journey
            .legs
            .push(Self::from_trails(Story::Return, trails, projection)?.line);
        Some(journey)
    }

    pub fn firefly_shot(&self, seconds: f64) -> Shot {
        self.sample_flight(KEYS, seconds)
    }

    pub(super) fn sample_flight(&self, keys: &[[f64; 6]], seconds: f64) -> Shot {
        let t = seconds.clamp(0., self.story.duration());
        let i = keys.partition_point(|k| k[0] < t).clamp(1, keys.len() - 1);
        let dt = keys[i][0] - keys[i - 1][0];
        let u = (t - keys[i - 1][0]) / dt;
        let sample = |j: usize| {
            let value = |k: usize| match j {
                1 => self.line[k].1.x,
                2 => self.line[k].1.y,
                _ => keys[k][j],
            };
            let slope = |k: usize| (value(k + 1) - value(k)) / (keys[k + 1][0] - keys[k][0]);
            let speed = |k: usize| {
                if k == 0 || k + 1 == keys.len() {
                    0.
                } else {
                    tangent(slope(k - 1), slope(k))
                }
            };
            value(i - 1)
                + (value(i) - value(i - 1)) * u * u * (3. - 2. * u)
                + dt * u * (1. - u) * ((1. - u) * speed(i - 1) - u * speed(i))
        };
        Shot {
            point: DVec2::new(sample(1), sample(2)),
            altitude: sample(3),
            bearing: sample(4),
            pitch: sample(5),
        }
    }

    pub fn firefly_lamps(&self) -> impl Iterator<Item = DVec2> + '_ {
        self.legs
            .iter()
            .zip([875., 1000.])
            .flat_map(move |(line, start)| {
                [0., 12., 31., 45.].into_iter().map(move |gap| {
                    Self::along(
                        line,
                        (start + self.seconds() * 0.95 - gap).min(line.last().unwrap().0),
                    )
                })
            })
    }

    pub fn firefly_weather(&self, values: &mut CellValues) {
        let t = self.seconds();
        let front = ease(t, 69., 84.) - ease(t, 97., 111.);
        values.t_c = 15.;
        values.cloud_pct = 2. + 94. * front;
        values.rh_pct = 58. + 37. * front;
        values.wind_kmh = 2. + 33. * front;
        values.rain_mm_h = 5. * front;
        values.precip_mm_h = values.rain_mm_h;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn journey() -> Journey {
        let trails =
            pyren3d_terrain::parse_trails(include_str!("../../assets/trails.geojson")).unwrap();
        Journey::from_trails(
            Story::Firefly,
            &trails,
            LocalProjection::local_equirectangular(0.615, 42.66),
        )
        .unwrap()
    }

    #[test]
    fn uninterrupted_night_flight_climbs_above_aneto_and_passes_both_refuges() {
        let mut j = journey();
        assert_eq!(j.story.duration(), 180.);
        assert_eq!(KEYS.last().unwrap()[0], j.story.duration());
        j.paused = false;
        let mut last = j.firefly_shot(0.);
        let mut distance = 0.;
        for frame in 1..=5400 {
            let t = frame as f64 / 30.;
            let shot = j.firefly_shot(t);
            let delta = shot.point.distance(last.point);
            distance += delta;
            assert!(
                delta < 7.5 && (shot.altitude - last.altitude).abs() < 2.5,
                "jump at {t}s"
            );
            assert!(
                (shot.pitch - last.pitch).abs() < 1. && (shot.bearing - last.bearing).abs() < 1.2
            );
            last = shot;
        }
        assert!(distance > 13000.);
        for (t, x, z) in [(39., 2935., 1037.), (157., 2204., 4468.)] {
            j.seek(t);
            assert!(j.position(0.).distance(DVec2::new(x, z)) < 50.);
            assert!(!j.walking());
            assert_eq!(j.firefly_lamps().count(), 8);
        }
        assert!(j.firefly_shot(79.).altitude > 3404.);
        assert!(j.firefly_shot(122.).pitch > 30.);
    }

    #[test]
    fn the_storm_clears_for_the_perseids_and_second_party() {
        let mut j = journey();
        let mut weather = pyren3d_terrain::weather::ScenarioId::BeauFroid
            .scenario()
            .values;
        for t in [0., 84., 96., 121., 150., 180.] {
            j.seek(t);
            j.firefly_weather(&mut weather);
            assert_eq!(weather.rain_mm_h > 0., (84. ..=96.).contains(&t));
            let sun = pyren3d_terrain::lighting(
                pyren3d_terrain::SunMode::RealTime,
                j.scene_ms(),
                42.66,
                0.615,
            );
            assert!(sun.elevation_deg < -8.);
        }
        assert!(j.paused);
        j.seek(121.);
        let p = j.position(0.);
        j.advance(0.3);
        assert_eq!(j.position(0.), p);
        j.seek(124.);
        let q = j.position(0.);
        j.seek(121.);
        assert_eq!(j.ahead(), q);
    }
}
