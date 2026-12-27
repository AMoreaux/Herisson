//! The landscape style and the quality shared by terrain and vegetation.
use pyren3d_terrain::{default_level, vegetation::Density, GpuClass, Habillage};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Landscape {
    Illustrated,
    Diorama,
    Realistic,
}

impl Landscape {
    /// A shared desktop link must not start imagery or LiDAR on mobile.
    /// Keep a compatible saved style, without rewriting the desktop preference.
    pub fn for_device(
        request: Option<&str>,
        saved: Option<&str>,
        legacy: bool,
        mobile: bool,
    ) -> Self {
        let link = request.filter(|s| !mobile && *s == "realiste");
        let style = Self::from_storage(link.or(saved), legacy);
        if mobile && style == Self::Realistic {
            Self::Illustrated
        } else {
            style
        }
    }

    pub fn from_storage(value: Option<&str>, legacy_diorama: bool) -> Self {
        match value {
            Some("realiste") => Self::Realistic,
            Some("diorama") => Self::Diorama,
            None if legacy_diorama => Self::Diorama,
            _ => Self::Illustrated,
        }
    }

    pub fn habillage(self) -> Habillage {
        match self {
            Self::Illustrated | Self::Diorama => Habillage::Cretes,
            Self::Realistic => Habillage::Photo,
        }
    }
}

pub fn style(key: &str) -> Option<Habillage> {
    match key.trim().to_ascii_lowercase().as_str() {
        "cretes" => Some(Habillage::Cretes),
        "photo" => Some(Habillage::Photo),
        _ => None,
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Quality {
    Auto,
    Eco,
    Balanced,
    Detailed,
    High,
    Ultra,
}

impl Quality {
    pub fn from_level(level: u8) -> Self {
        match level {
            0 => Self::Eco,
            1 => Self::Balanced,
            2 => Self::Detailed,
            3 => Self::High,
            4 => Self::Ultra,
            _ => Self::Auto,
        }
    }

    // Preserve legacy numeric preferences.
    pub fn from_key(key: &str) -> Self {
        match key {
            "eco" | "0" => Self::Eco,
            "balanced" => Self::Balanced,
            "detailed" => Self::Detailed,
            "ultra" => Self::Ultra,
            "high" | "3" => Self::High,
            _ => Self::Auto,
        }
    }

    pub fn key(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Eco => "eco",
            Self::Balanced => "balanced",
            Self::Detailed => "detailed",
            Self::High => "high",
            Self::Ultra => "ultra",
        }
    }

    /// Only the 3D framebuffer uses this ratio. Labels and controls stay in CSS pixels.
    pub fn render_ratio(self, native: f64, level: u8) -> f64 {
        match (self, level) {
            (Self::Eco, _) | (Self::Auto, 1) => native.min(1.5),
            (Self::Auto, 0) => native.min(1.0),
            _ => native,
        }
    }

    /// Extra samples on low-DPI desktop displays only. Leave enough room
    /// for rounding beneath the 4.2 MP resolve limit, never reduce native DPI.
    pub fn diorama_ratio(self, native: f64, area: f64) -> f64 {
        let target: f64 = match self {
            Self::High => 1.5,
            Self::Ultra => 2.,
            _ => return native,
        };
        native.max(target.min((4_180_000. / area.max(1.)).sqrt()))
    }

    pub fn level(self, class: GpuClass) -> u8 {
        match self {
            Self::Auto => default_level(class),
            Self::Eco => 0,
            Self::Balanced => 1,
            Self::Detailed => 2,
            Self::High => 3,
            Self::Ultra => 4,
        }
    }
}

pub fn density(level: u8) -> Density {
    match level {
        0 => Density::Leger,
        1 => Density::Moyen,
        _ => Density::Complet,
    }
}

/// Only the 3D surface is scaled. Camera changes keep the same frame clock.
#[derive(Default)]
pub struct MobileFrames {
    mean_ms: f64,
    elapsed: f64,
    samples: u32,
    scale: usize,
    stable: u8,
    still_ms: f64,
    cooldown_ms: f64,
}

impl MobileFrames {
    const RATIOS: [f64; 5] = [1.5, 1.25, 1., 0.875, 0.75];

    const STILL_PIXELS: f64 = 1_500_000.;
    const STILL_MS: f64 = 2500.;

    pub fn update(
        &mut self,
        ms: f64,
        stationary: bool,
        quality: Quality,
        level: u8,
        native: f64,
        area: f64,
    ) -> f64 {
        // Conservative auto settings may try one extra step while still.
        // Keep the existing moving ceiling and respect the Eco override.
        let ceiling = if quality == Quality::Auto && level == 1 {
            native.min(1.75)
        } else {
            quality.render_ratio(native, level)
        };
        let best = Self::RATIOS[0];
        let can_boost = ceiling > best && area * best * best < Self::STILL_PIXELS;
        self.observe(ms, level == 0, stationary && can_boost);
        self.ratio(ceiling, area)
    }

    fn observe(&mut self, ms: f64, low: bool, stationary: bool) {
        let best = if low { 2 } else { 0 };
        self.scale = self.scale.max(best);
        if !ms.is_finite() || ms <= 0. || ms > 500. {
            self.still_ms = 0.;
            self.samples = 0;
            self.elapsed = 0.;
            self.stable = 0;
            return;
        }
        self.cooldown_ms = (self.cooldown_ms - ms).max(0.);
        if stationary && self.scale == 0 && self.cooldown_ms == 0. {
            self.still_ms += ms;
        } else {
            self.still_ms = 0.;
        }
        // Smooth display refresh quantisation (e.g. 2 or 3 vsyncs at 75 Hz).
        self.mean_ms += (ms - self.mean_ms) * 0.12;
        self.elapsed += ms;
        self.samples += 1;
        if self.elapsed < 2000. {
            return;
        }
        let mean = self.elapsed / f64::from(self.samples);
        self.samples = 0;
        self.elapsed = 0.;
        if mean > 37. {
            // A costly still view should fall back to the normal moving
            // resolution first. Avoid retrying it every few seconds.
            if self.still_ms >= Self::STILL_MS {
                self.still_ms = 0.;
                self.cooldown_ms = 30000.;
                self.stable = 0;
                return;
            }
            self.scale = (self.scale + 1).min(Self::RATIOS.len() - 1);
        }
        // Require five healthy windows before trying the next resolution.
        if mean < 34.5 && self.scale > best {
            self.stable += 1;
            if self.stable == 5 {
                self.scale -= 1;
                self.stable = 0;
            }
        } else {
            self.stable = 0;
        }
    }

    pub fn foliage_sample(&self) -> f64 {
        // The foliage regulator is calibrated for 60 Hz.
        self.mean_ms * 0.5
    }

    fn ratio(&self, native: f64, area: f64) -> f64 {
        // Bound the extra work on tablets. Never reduce the regular ratio
        // just because the camera stopped.
        let base = Self::RATIOS[self.scale];
        let limit = (Self::STILL_PIXELS / area.max(1.)).sqrt();
        let still = if self.still_ms >= 2. * Self::STILL_MS {
            2.
        } else if self.still_ms >= Self::STILL_MS {
            1.75
        } else {
            0.
        };
        native.min(base.max(limit.min(still)))
    }
}

/// During desktop stories reduce fill rate before dropping terrain detail.
/// A slow window costs one step. Recovery requires sustained headroom.
#[derive(Default)]
pub struct StoryFrames {
    step: usize,
    elapsed: f64,
    count: u32,
    healthy: u8,
}

impl StoryFrames {
    const SCALES: [f64; 4] = [1., 0.86, 0.73, 0.62];

    pub fn observe(&mut self, ms: f64) {
        if !ms.is_finite() || ms <= 0. || ms > 250. {
            return;
        }
        self.elapsed += ms;
        self.count += 1;
        if self.elapsed < 1500. || self.count < 15 {
            return;
        }
        let mean = self.elapsed / f64::from(self.count);
        self.elapsed = 0.;
        self.count = 0;
        if mean < 18. && self.step > 0 {
            self.healthy += 1;
            if self.healthy >= 5 {
                self.step -= 1;
                self.healthy = 0;
            }
        } else {
            self.healthy = 0;
            if mean > 22. {
                self.step = (self.step + 1).min(Self::SCALES.len() - 1);
            }
        }
    }

    pub fn at_floor(&self) -> bool {
        self.step == Self::SCALES.len() - 1
    }

    pub fn ratio(&self, native: f64, area: f64) -> f64 {
        // A dense display need not run the fragment shaders at 4K.
        let limit = (2_400_000. / area.max(1.)).sqrt();
        let base = native.min(limit);
        (base * Self::SCALES[self.step]).max(base.min(0.8))
    }
}

/// Only skip scene work. Preserve elapsed time for visual animations.
#[derive(Default)]
pub struct IdleRender {
    still_ms: f64,
    pending_ms: f64,
}

impl IdleRender {
    pub fn advance(&mut self, ms: f64, stationary: bool) -> Option<f64> {
        if stationary && (0.0..=100.0).contains(&ms) {
            self.still_ms += ms;
        } else {
            self.still_ms = 0.;
        }
        self.pending_ms += ms;
        if self.still_ms >= 1000. && self.pending_ms < 98. {
            return None;
        }
        Some(std::mem::take(&mut self.pending_ms))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn idle_render_keeps_animation_time_and_wakes_immediately() {
        let mut clock = IdleRender::default();
        let tick = 1000. / 30.;
        for _ in 0..29 {
            assert_eq!(clock.advance(tick, true), Some(tick));
        }
        for _ in 0..10 {
            assert_eq!(clock.advance(tick, true), None);
            assert_eq!(clock.advance(tick, true), None);
            assert_eq!(clock.advance(tick, true), Some(100.));
        }
        assert_eq!(clock.advance(tick, true), None);
        assert_eq!(clock.advance(tick, false), Some(2. * tick));
        assert_eq!(clock.advance(tick, true), Some(tick));
        assert_eq!(clock.advance(500., true), Some(500.));
    }

    #[test]
    fn story_resolution_keeps_detail_and_recovers_without_oscillating() {
        let mut frames = StoryFrames::default();
        let area = 1280. * 720.;
        assert!(frames.ratio(3., area).powi(2) * area < 2_400_001.);
        frames.observe(6000.);
        for _ in 0..180 {
            frames.observe(30.);
        }
        assert!(frames.at_floor());
        assert_eq!(frames.ratio(1., area), 0.8);
        for _ in 0..380 {
            frames.observe(16.);
        }
        assert!(frames.at_floor());
        for _ in 0..1800 {
            frames.observe(16.);
        }
        assert_eq!(frames.ratio(1.5, area), 1.5);
    }

    #[test]
    fn mobile_auto_and_eco_respect_their_still_ceiling() {
        for (quality, level, expected) in [
            (Quality::Auto, 1, 1.75),
            (Quality::Auto, 2, 2.),
            (Quality::Eco, 0, 1.),
        ] {
            let mut frames = MobileFrames::default();
            for _ in 0..180 {
                frames.update(33.34, true, quality, level, 3., 330000.);
            }
            assert_eq!(
                frames.update(33.34, true, quality, level, 3., 330000.),
                expected
            );
            assert_eq!(
                frames.update(33.34, false, quality, level, 3., 330000.),
                expected.min(1.5)
            );
        }
    }

    #[test]
    fn still_mobile_view_steps_up_then_drops_on_motion() {
        let mut frames = MobileFrames::default();
        for _ in 0..74 {
            frames.observe(33.34, false, true);
        }
        assert_eq!(frames.ratio(3., 330000.), 1.5);
        frames.observe(33.34, false, true);
        assert_eq!(frames.ratio(3., 330000.), 1.75);
        for _ in 0..75 {
            frames.observe(33.34, false, true);
        }
        assert_eq!(frames.ratio(3., 330000.), 2.);
        assert_eq!(frames.ratio(1., 330000.), 1.);
        assert_eq!(frames.ratio(3., 1000000.), 1.5);
        assert!(frames.ratio(3., 500000.).powi(2) * 500000. <= 1500001.);
        frames.observe(33.34, false, false);
        assert_eq!(frames.ratio(3., 330000.), 1.5);
    }

    #[test]
    fn slow_still_view_cools_down_and_cannot_override_eco() {
        let mut frames = MobileFrames::default();
        for _ in 0..180 {
            frames.observe(33.34, false, true);
        }
        for _ in 0..50 {
            frames.observe(40., false, true);
        }
        assert_eq!(frames.ratio(3., 330000.), 1.5);
        for _ in 0..600 {
            frames.observe(33.34, false, true);
        }
        assert_eq!(frames.ratio(3., 330000.), 1.5);
        for _ in 0..500 {
            frames.observe(33.34, false, true);
        }
        assert_eq!(frames.ratio(3., 330000.), 2.);
        frames.observe(800., false, true);
        assert_eq!(frames.ratio(3., 330000.), 1.5);
        for _ in 0..180 {
            frames.observe(33.34, true, true);
        }
        assert_eq!(frames.ratio(3., 330000.), 1.);
    }

    #[test]
    fn uneven_refresh_is_not_mobile_overload() {
        let mut frames = MobileFrames::default();
        for _ in 0..300 {
            frames.observe(26.66, false, false);
            frames.observe(40., false, false);
            assert!(frames.foliage_sample() < 18.5);
        }
        assert_eq!(frames.ratio(3., 330000.), 1.5);
    }

    #[test]
    fn mobile_resolution_recovers_slowly_and_respects_low_detail() {
        let mut frames = MobileFrames::default();
        for _ in 0..50 {
            frames.observe(40., false, false);
        }
        assert_eq!(frames.ratio(3., 330000.), 1.25);
        frames.observe(10_000., false, false);
        for _ in 0..240 {
            frames.observe(33.34, false, false);
        }
        assert_eq!(frames.ratio(3., 330000.), 1.25);
        for _ in 0..60 {
            frames.observe(33.34, false, false);
        }
        assert_eq!(frames.ratio(3., 330000.), 1.5);
        for _ in 0..200 {
            frames.observe(50., true, false);
        }
        assert_eq!(frames.ratio(3., 330000.), 0.75);
        for _ in 0..1000 {
            frames.observe(33.34, true, false);
        }
        assert_eq!(frames.ratio(3., 330000.), 1.);
    }

    #[test]
    fn desktop_only_style_ignores_mobile_deep_links_and_stale_preferences() {
        use Landscape::*;
        let real = Some("realiste");
        assert_eq!(Landscape::for_device(real, None, false, false), Realistic);
        assert_eq!(
            Landscape::for_device(real, Some("diorama"), false, true),
            Diorama
        );
        assert_eq!(Landscape::for_device(None, real, false, true), Illustrated);
        assert_eq!(Landscape::for_device(real, real, false, true), Illustrated);
        assert_eq!(Landscape::for_device(real, None, true, true), Diorama);
    }

    #[test]
    fn landscape_migrates_diorama_and_only_realistic_loads_photos() {
        use Landscape::*;
        assert_eq!(Landscape::from_storage(None, false), Illustrated);
        assert_eq!(Landscape::from_storage(None, true), Diorama);
        assert_eq!(Landscape::from_storage(Some("illustre"), true), Illustrated);
        assert_eq!(Landscape::from_storage(Some("unknown"), true), Illustrated);
        assert_eq!(Landscape::from_storage(Some("diorama"), false), Diorama);
        assert_eq!(Landscape::from_storage(Some("realiste"), true), Realistic);
        assert_eq!(Illustrated.habillage().factor(), 0.);
        assert_eq!(Diorama.habillage().factor(), 0.);
        assert_eq!(Realistic.habillage().factor(), 1.);
        assert_eq!(style("photo"), Some(Habillage::Photo));
        assert_eq!(style("cretes"), Some(Habillage::Cretes));
        for key in ["relief", "mix", "mix:60", "unknown"] {
            assert_eq!(style(key), None);
        }
    }

    #[test]
    fn diorama_limits_extra_pixels_to_explicit_desktop_presets() {
        use Quality::*;
        for quality in [Eco, Balanced, Detailed, Auto] {
            assert_eq!(quality.diorama_ratio(1., 900_000.), 1.);
        }
        assert_eq!(High.diorama_ratio(1., 900_000.), 1.5);
        assert_eq!(Ultra.diorama_ratio(1., 900_000.), 2.);
        assert_eq!(High.diorama_ratio(2., 2_000_000.), 2.);
        assert_eq!(Ultra.diorama_ratio(1., 8_000_000.), 1.);
        let ratio = Ultra.diorama_ratio(1., 1920. * 1080.);
        assert!((1.4..1.43).contains(&ratio));
    }

    #[test]
    fn render_density_tracks_quality_without_supersampling() {
        use Quality::*;
        assert_eq!(Eco.render_ratio(2., 0), 1.5);
        assert_eq!(High.render_ratio(3., 3), 3.);
        assert_eq!(Auto.render_ratio(2., 2), 2.);
        assert_eq!(Auto.render_ratio(2., 1), 1.5);
        assert_eq!(Auto.render_ratio(2., 0), 1.);
        assert_eq!(Eco.render_ratio(1., 0), 1.);
    }

    #[test]
    fn quality_survives_reload_and_auto_uses_the_current_device() {
        use Quality::*;
        for level in 0..=4 {
            assert_eq!(Quality::from_level(level).level(GpuClass::Software), level);
        }
        for quality in [Auto, Eco, Balanced, Detailed, High, Ultra] {
            assert_eq!(Quality::from_key(quality.key()), quality);
        }
        assert_eq!(Quality::from_key("0"), Eco);
        assert_eq!(Quality::from_key("3"), High);
        for key in ["", "1", "2", "invalid"] {
            assert_eq!(Quality::from_key(key), Auto);
        }
        assert_eq!(Auto.level(GpuClass::Software), 0);
        assert_eq!(Auto.level(GpuClass::Integrated), 1);
        assert_eq!(Auto.level(GpuClass::Discrete), 2);
        assert_eq!(Eco.level(GpuClass::Discrete), 0);
        assert_eq!(High.level(GpuClass::Integrated), 3);
        assert_eq!(density(0), Density::Leger);
        assert_eq!(density(1), Density::Moyen);
        assert_eq!(density(2), Density::Complet);
        assert_eq!(density(3), Density::Complet);
    }
}
