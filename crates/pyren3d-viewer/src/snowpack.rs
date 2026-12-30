//! Visual snow cover. Never used by trail grip, weather or save data.
use pyren3d_terrain::{
    aventure::climate::snow_line_m,
    vegetation::smoothstep,
    weather::{atmo::freezing_altitude, Conditions, MeteoParams},
};

/// Sixteen altitude samples from 600 to 3600 m. Matches snow_cover in WGSL.
#[derive(Default)]
pub struct Snowpack {
    pub bands: [[f32; 4]; 4],
    fallen: [[f32; 4]; 4],
    erosion: [[f32; 4]; 4],
}

fn sample(bands: &[[f32; 4]; 4], altitude: f32) -> f32 {
    let level = ((altitude - 600.) / 200.).clamp(0., 15.);
    let i = (level as usize).min(14);
    let at = |j: usize| bands[j / 4][j % 4];
    at(i) + (at(i + 1) - at(i)) * (level - i as f32)
}

impl Snowpack {
    pub fn cover(&self, altitude: f32) -> f32 {
        sample(&self.bands, altitude)
    }

    pub fn erosion(&self, altitude: f32) -> f32 {
        sample(&self.erosion, altitude)
    }

    pub fn advance(
        &mut self,
        seconds: f32,
        adventure_month: Option<u32>,
        weather: impl Fn(f64) -> Option<Conditions>,
    ) {
        for (i, cover) in self.bands.iter_mut().flatten().enumerate() {
            self.erosion[i / 4][i % 4] = seconds / 1200.;
            let altitude = 600. + 200. * i as f64;
            let Some(c) = weather(altitude) else {
                continue;
            };
            let temp = c.t_c as f32;
            let rain = c.precip_mm_h as f32;
            // Compress a storm into a few minutes. A dusting sticks more
            // slowly near freezing. Dry cold alone never creates snow.
            let change = if c.snowing {
                let fall = (c.snowfall_cm_h as f32).max(0.7 * rain).min(6.);
                fall * (0.25 + 0.75 * smoothstep(0., 5., -temp)) / 120.
            } else {
                -(temp.clamp(0., 15.) * 0.0012 + rain.min(10.) * 0.002)
            };
            // The same snow that builds the mantle fills tracks even
            // after the cover reaches saturation. Wind scours the edges.
            let wind = (c.wind_mps as f32).clamp(0., 24.);
            self.erosion[i / 4][i % 4] += seconds * (wind * wind / 35000. + change.max(0.));
            let fallen = &mut self.fallen[i / 4][i % 4];
            *fallen = (*fallen + change * seconds).clamp(0., 1.);
            // The shader adds local slope and exposure. Blend across altitude
            // bands so the winter mantle is present even on the first frame.
            // Keep it out of the transient accumulation when the season changes.
            *cover = adventure_month.map_or(*fallen, |month| {
                let north = snow_line_m(month, true) as f32;
                let south = snow_line_m(month, false) as f32;
                let seasonal = 0.8 * smoothstep(north - 140., south, altitude as f32);
                // Fade the band just below the freezing level too. Otherwise
                // snow can be invisible for nearly 200 m above the snow line.
                let recent = if c.fresh_snow {
                    0.7
                } else if c.wet {
                    let line = freezing_altitude(MeteoParams::v1(), c.t_c, altitude);
                    0.55 * (1. - smoothstep(0., 200., (line - altitude) as f32))
                } else {
                    0.
                };
                fallen.max(seasonal).max(recent)
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::weather::{conditions_at, ScenarioId, Source};

    fn advance(pack: &mut Snowpack, seconds: f32, id: ScenarioId) {
        pack.advance(seconds, None, |z| {
            Some(conditions_at(
                MeteoParams::v1(),
                &id.scenario().values,
                Source::Scenario(id),
                z,
            ))
        });
    }

    #[test]
    fn adventure_opens_with_the_seasonal_mantle_and_recent_snow() {
        let mut pack = Snowpack::default();
        let weather = |rain| {
            let mut v = ScenarioId::BeauFroid.scenario().values;
            v.elevation_m = 2810.;
            v.t_c = 0.;
            v.recent_precip_mm = rain;
            v.recent_snow_cm = 0.;
            move |z| Some(conditions_at(MeteoParams::v1(), &v, Source::Adventure, z))
        };
        pack.advance(0., Some(1), weather(0.));
        assert!(pack.cover(2975.) >= 0.74);
        assert_eq!(pack.cover(1600.), 0.);
        pack.advance(0., Some(8), weather(0.));
        assert_eq!(pack.cover(2975.), 0.);
        pack.advance(0., Some(8), weather(2.));
        assert!(pack.cover(2820.) > 0.5);
        assert!(pack.cover(2975.) > 0.5);
        assert_eq!(pack.cover(1600.), 0.);
        pack.advance(0., None, weather(0.));
        assert_eq!(pack.cover(2975.), 0.);
    }

    #[test]
    fn cold_peaks_whiten_first_but_rain_in_the_valley_never_accumulates() {
        let mut pack = Snowpack::default();
        advance(&mut pack, 20., ScenarioId::Neige);
        let valley = pack.bands[1][1]; // 1600 m
        let slope = pack.bands[1][3]; // 2000 m
        let summit = pack.bands[3][0]; // 3000 m
        assert_eq!(valley, 0.);
        assert!(0. < slope && slope < summit && summit < 1.);
        advance(&mut pack, 180., ScenarioId::Neige);
        assert_eq!(pack.bands[3][0], 1.);
        assert_eq!(pack.bands[1][1], 0.);
    }

    #[test]
    fn dry_cold_preserves_snow_and_thaw_clears_lower_slopes_first() {
        let mut pack = Snowpack::default();
        advance(&mut pack, 60., ScenarioId::BeauFroid);
        assert_eq!(pack.bands, [[0.; 4]; 4]);
        advance(&mut pack, 240., ScenarioId::Neige);
        advance(&mut pack, 60., ScenarioId::BeauFroid);
        assert_eq!(pack.bands[3][0], 1.);
        pack.advance(20., None, |z| {
            let id = ScenarioId::Chaud;
            let mut c = conditions_at(
                MeteoParams::v1(),
                &id.scenario().values,
                Source::Scenario(id),
                z,
            );
            c.t_c = (2700. - z) * 0.0065;
            Some(c)
        });
        assert!(pack.bands[1][3] > 0. && pack.bands[1][3] < 1.);
        assert_eq!(pack.bands[3][0], 1.);
        advance(&mut pack, 100., ScenarioId::Chaud);
        assert_eq!(pack.bands, [[0.; 4]; 4]);
    }
}
