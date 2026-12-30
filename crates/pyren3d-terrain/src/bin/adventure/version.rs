//! Private replay versions are independent of both the movement revision
//! and the physiological checkpoint shared with the offline viewer.
use flate2::Crc;
use serde::{Deserialize, Deserializer, Serialize};

pub const PROTOCOL: u16 = 1;

// Keep the original terrain and catalogue pins when resuming an existing walk.
const BEFORE_CROSSINGS: u32 = 2_428_989_977;
const WITH_CROSSINGS: u32 = 2_189_853_266;
pub(super) const WITH_LAKE_SHORES: u32 = 1_260_681_139;
pub(super) const WITH_RIDGES: u32 = 3_814_235_889;
const WITH_ZLIB_TERRAIN: u32 = 2_019_581_594;
const WITH_FINE_TERRAIN: u32 = 1_613_691_179;
const PRE_CAMP_CRC: u32 = 81_188_179;
const CAMP_CRC: u32 = 2_376_007_184;
const BREAKFAST_CRC: u32 = 2_767_199_934;
const KITCHEN_CRC: u32 = 50_715_976;
const SHORTS_CRC: u32 = 1_441_142_267;
const ALPINE_CRC: u32 = 477_099_144;
const PARAGLIDER_CRC: u32 = 867_281_449;
const CLIMBING_CRC: u32 = 2_842_208_545;
const DINNER_CRC: u32 = 2_339_274_905;
const COFFEE_CRC: u32 = 1_942_784_595;
const NAVIGATION_CRC: u32 = 2_783_549_145;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Simulation {
    schema: u16,
    engine: u16,
    pub rules: u16,
    pub terrain: String,
    terrain_crc: u32,
    pub catalogue: String,
    catalogue_crc: u32,
}

impl Simulation {
    pub fn current(terrain_crc: u32) -> Self {
        let mut catalogue = Crc::new();
        catalogue.update(include_bytes!(
            "../../../../pyren3d-viewer/donnees/catalogue-equipements.v1.json"
        ));
        Self {
            schema: 1,
            engine: 1,
            rules: 1,
            terrain: "maladeta-4".into(),
            terrain_crc,
            catalogue: pyren3d_terrain::catalogue::bundled().revision.clone(),
            catalogue_crc: catalogue.sum(),
        }
    }

    // Only an absent field denotes the pre-versioning format. Explicit
    // null, incomplete data and unknown fields must never opt into migration.
    pub fn present<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Self>, D::Error> {
        Self::deserialize(d).map(Some)
    }

    fn accepts_previous_catalogue(&self, pin: &Self) -> bool {
        if self.catalogue_crc != PARAGLIDER_CRC
            || !matches!(
                pin.catalogue_crc,
                PRE_CAMP_CRC
                    | CAMP_CRC
                    | BREAKFAST_CRC
                    | KITCHEN_CRC
                    | NAVIGATION_CRC
                    | SHORTS_CRC
                    | COFFEE_CRC
                    | DINNER_CRC
                    | CLIMBING_CRC
                    | ALPINE_CRC
            )
        {
            return false;
        }
        let mut previous = self.clone();
        previous.catalogue_crc = pin.catalogue_crc;
        pin == &previous
    }

    // Saves keep their original terrain pin across map corrections.
    // Other terrain builds and changes to rules still require an exact match.
    fn accepts_previous_terrain(&self, pin: &Self) -> bool {
        if self.terrain_crc != WITH_FINE_TERRAIN
            || !matches!(
                pin.terrain_crc,
                BEFORE_CROSSINGS
                    | WITH_CROSSINGS
                    | WITH_LAKE_SHORES
                    | WITH_RIDGES
                    | WITH_ZLIB_TERRAIN
            )
        {
            return false;
        }
        let mut previous = self.clone();
        previous.terrain_crc = pin.terrain_crc;
        pin == &previous || previous.accepts_previous_catalogue(pin)
    }

    pub fn check(&self, saved: Option<&Self>) -> Result<(), String> {
        match saved {
            Some(pin)
                if pin == self
                    || self.accepts_previous_catalogue(pin)
                    || self.accepts_previous_terrain(pin) =>
            {
                Ok(())
            }
            None if self.engine == 1
                && self.schema == 1
                && self.rules == 1
                && self.terrain == "maladeta-4"
                && self.catalogue == "2026-12-17" =>
            {
                Ok(())
            }
            _ => Err(
                "Version de simulation incompatible. Le carnet personnel reste disponible.".into(),
            ),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pre_camp_saves_keep_their_pin_and_other_checks_stay_strict() {
        let current = Simulation::current(123);
        assert_eq!(current.catalogue_crc, PARAGLIDER_CRC);
        let alpine = Simulation {
            catalogue_crc: ALPINE_CRC,
            ..current.clone()
        };
        assert!(current.check(Some(&alpine)).is_ok());
        assert!(alpine.check(Some(&current)).is_err());
        let climbing = Simulation {
            catalogue_crc: CLIMBING_CRC,
            ..current.clone()
        };
        assert!(current.check(Some(&climbing)).is_ok());
        assert!(climbing.check(Some(&current)).is_err());
        let dinner = Simulation {
            catalogue_crc: DINNER_CRC,
            ..current.clone()
        };
        assert!(current.check(Some(&dinner)).is_ok());
        let coffee = Simulation {
            catalogue_crc: COFFEE_CRC,
            ..current.clone()
        };
        assert!(current.check(Some(&coffee)).is_ok());
        let shorts = Simulation {
            catalogue_crc: SHORTS_CRC,
            ..current.clone()
        };
        assert!(current.check(Some(&shorts)).is_ok());
        let navigation = Simulation {
            catalogue_crc: NAVIGATION_CRC,
            ..current.clone()
        };
        assert!(current.check(Some(&navigation)).is_ok());
        let kitchen = Simulation {
            catalogue_crc: KITCHEN_CRC,
            ..current.clone()
        };
        assert!(current.check(Some(&kitchen)).is_ok());
        let breakfast = Simulation {
            catalogue_crc: BREAKFAST_CRC,
            ..current.clone()
        };
        assert!(current.check(Some(&breakfast)).is_ok());
        let camp = Simulation {
            catalogue_crc: CAMP_CRC,
            ..current.clone()
        };
        assert!(current.check(Some(&camp)).is_ok());
        let old = Simulation {
            catalogue_crc: PRE_CAMP_CRC,
            ..current.clone()
        };
        assert_ne!(old, current);
        assert!(current.check(Some(&old)).is_ok());
        for invalid in [
            Simulation {
                catalogue_crc: 42,
                ..old.clone()
            },
            Simulation {
                terrain_crc: 124,
                ..old.clone()
            },
            Simulation {
                rules: 2,
                ..old.clone()
            },
            Simulation {
                catalogue: "unknown".into(),
                ..old.clone()
            },
        ] {
            assert!(current.check(Some(&invalid)).is_err());
        }
        let future = Simulation {
            catalogue_crc: 42,
            ..current.clone()
        };
        assert!(future.check(Some(&old)).is_err());
    }

    #[test]
    fn fine_terrain_preserves_only_known_previous_terrain_pins() {
        let current = Simulation::current(WITH_FINE_TERRAIN);
        for crc in [
            BEFORE_CROSSINGS,
            WITH_CROSSINGS,
            WITH_LAKE_SHORES,
            WITH_RIDGES,
            WITH_ZLIB_TERRAIN,
        ] {
            let mut saved = Simulation::current(crc);
            assert!(current.check(Some(&saved)).is_ok());
            assert!(saved.check(Some(&current)).is_err());
            saved.catalogue_crc = ALPINE_CRC;
            assert!(current.check(Some(&saved)).is_ok());
            saved.terrain_crc += 1;
            assert!(current.check(Some(&saved)).is_err());
            saved.terrain_crc = crc;
            saved.rules += 1;
            assert!(current.check(Some(&saved)).is_err());
        }
    }

    #[test]
    fn only_the_first_engine_can_adopt_an_unversioned_save() {
        let current = Simulation::current(123);
        assert!(current.check(None).is_ok());
        let next = Simulation {
            engine: 2,
            ..current.clone()
        };
        assert!(next.check(None).is_err());
        assert!(next.check(Some(&current)).is_err());
        assert!(next.check(Some(&next)).is_ok());
    }
}
