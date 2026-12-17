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
    High,
}

impl Quality {
    // Migrate explicit extremes of the old relief slider. Intermediate steps
    // are now selected by the GPU and the frame-time governor.
    pub fn from_key(key: &str) -> Self {
        match key {
            "eco" | "0" => Self::Eco,
            "high" | "3" => Self::High,
            _ => Self::Auto,
        }
    }

    pub fn key(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Eco => "eco",
            Self::High => "high",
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
            Self::High => 3,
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

#[cfg(test)]
mod tests {
    use super::*;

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
        for quality in [Auto, Eco, High] {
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
