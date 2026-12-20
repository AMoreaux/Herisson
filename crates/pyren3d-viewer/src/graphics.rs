//! The two landscape styles and the quality shared by terrain and vegetation.
use pyren3d_terrain::{default_level, vegetation::Density, GpuClass, Habillage};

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
}

impl MobileFrames {
    const RATIOS: [f64; 5] = [1.5, 1.25, 1., 0.875, 0.75];

    pub fn observe(&mut self, ms: f64, low: bool) {
        let best = if low { 2 } else { 0 };
        self.scale = self.scale.max(best);
        if !ms.is_finite() || ms <= 0. || ms > 500. {
            self.samples = 0;
            self.elapsed = 0.;
            self.stable = 0;
            return;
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

    pub fn ratio(&self, native: f64) -> f64 {
        native.min(Self::RATIOS[self.scale])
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

#[cfg(test)]
mod tests {
    use super::*;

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
    fn uneven_refresh_is_not_mobile_overload() {
        let mut frames = MobileFrames::default();
        for _ in 0..300 {
            frames.observe(26.66, false);
            frames.observe(40., false);
            assert!(frames.foliage_sample() < 18.5);
        }
        assert_eq!(frames.ratio(3.), 1.5);
    }

    #[test]
    fn mobile_resolution_recovers_slowly_and_respects_low_detail() {
        let mut frames = MobileFrames::default();
        for _ in 0..50 {
            frames.observe(40., false);
        }
        assert_eq!(frames.ratio(3.), 1.25);
        frames.observe(10_000., false);
        for _ in 0..240 {
            frames.observe(33.34, false);
        }
        assert_eq!(frames.ratio(3.), 1.25);
        for _ in 0..60 {
            frames.observe(33.34, false);
        }
        assert_eq!(frames.ratio(3.), 1.5);
        for _ in 0..200 {
            frames.observe(50., true);
        }
        assert_eq!(frames.ratio(3.), 0.75);
        for _ in 0..1000 {
            frames.observe(33.34, true);
        }
        assert_eq!(frames.ratio(3.), 1.);
    }

    #[test]
    fn only_the_two_supported_styles_can_be_selected() {
        assert_eq!(style("photo"), Some(Habillage::Photo));
        assert_eq!(style("cretes"), Some(Habillage::Cretes));
        for key in ["relief", "mix", "mix:60", "unknown"] {
            assert_eq!(style(key), None);
        }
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
