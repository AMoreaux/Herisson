//! Transient visual cover. Never used by trail grip, weather or save data.
use pyren3d_terrain::{vegetation::smoothstep, weather::Conditions};

/// Sixteen altitude samples from 600 to 3600 m. Matches snow_cover in WGSL.
#[derive(Default)]
pub struct Snowpack {
    pub bands: [[f32; 4]; 4],
}

impl Snowpack {
    pub fn advance(&mut self, seconds: f32, weather: impl Fn(f64) -> Option<Conditions>) {
        for (i, cover) in self.bands.iter_mut().flatten().enumerate() {
            let Some(c) = weather(600. + 200. * i as f64) else {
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
            *cover = (*cover + change * seconds).clamp(0., 1.);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::weather::{conditions_at, MeteoParams, ScenarioId, Source};

    fn advance(pack: &mut Snowpack, seconds: f32, id: ScenarioId) {
        pack.advance(seconds, |z| {
            Some(conditions_at(
                MeteoParams::v1(),
                &id.scenario().values,
                Source::Scenario(id),
                z,
            ))
        });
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
        pack.advance(20., |z| {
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
