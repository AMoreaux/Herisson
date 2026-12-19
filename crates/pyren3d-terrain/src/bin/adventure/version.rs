//! Private replay versions are independent of both the movement revision
//! and the physiological checkpoint shared with the offline viewer.
use flate2::Crc;
use serde::{Deserialize, Deserializer, Serialize};

pub const PROTOCOL: u16 = 1;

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

    pub fn check(&self, saved: Option<&Self>) -> Result<(), String> {
        match saved {
            Some(pin) if pin == self => Ok(()),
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
